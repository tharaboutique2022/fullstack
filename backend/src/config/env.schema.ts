import { z } from 'zod';

export type PaymentMode = 'test' | 'live';
export type AppEnvironment = 'development' | 'test' | 'staging' | 'production';

export class EnvValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

const PLACEHOLDER_SECRET = /(change[-_ ]?(this|me)|replace[-_ ]?(with|me)|placeholder|your[-_ ]?(long[-_ ])?(random[-_ ])?secret|example|secret)/i;
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0|.*\.local|.*\.localhost)$/i;
/** RFC1918 / link-local addresses are not reachable from the internet either. */
const PRIVATE_IP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/;

function emptyToUndefined(value: unknown) {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}
const optionalString = z.preprocess(emptyToUndefined, z.string().trim().optional());

const rawSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.preprocess(emptyToUndefined, z.enum(['development', 'test', 'staging', 'production']).optional()),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(4000)),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is required'),
  JWT_EXPIRES_IN: z.preprocess(emptyToUndefined, z.string().regex(/^\d+(s|m|h|d)$/, 'must look like 30m, 12h or 7d').default('30m')),
  CORS_ORIGIN: optionalString,
  APP_PUBLIC_URL: optionalString,
  TRUST_PROXY: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).max(10).optional()),
  PAYMENT_MODE: z.preprocess(emptyToUndefined, z.enum(['test', 'live']).default('test')),
  RAZORPAY_KEY_ID: optionalString,
  RAZORPAY_KEY_SECRET: optionalString,
  RAZORPAY_WEBHOOK_SECRET: optionalString,
  RAZORPAY_MERCHANT_NAME: z.preprocess(emptyToUndefined, z.string().default('Thara Boutique')),
  SMTP_HOST: optionalString,
  SMTP_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(587)),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  SMTP_FROM: z.preprocess(emptyToUndefined, z.string().default('Thara Boutique <noreply@tharaboutique.com>')),
  APP_NAME: z.preprocess(emptyToUndefined, z.string().default('Thara Boutique')),
  OWNER_EMAIL: z.preprocess(emptyToUndefined, z.string().trim().email('must be an email address').optional()),
  LOG_FORMAT: z.preprocess(emptyToUndefined, z.enum(['json', 'pretty']).optional()),
  SENTRY_DSN: optionalString,
  SENTRY_RELEASE: optionalString,
  RENDER_GIT_COMMIT: optionalString,
  STORAGE_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['cloudinary', 'r2', 'local']).optional()),
  R2_ACCOUNT_ID: optionalString,
  R2_ACCESS_KEY_ID: optionalString,
  R2_SECRET_ACCESS_KEY: optionalString,
  R2_BUCKET: optionalString,
  R2_PUBLIC_BASE_URL: optionalString,
  R2_FOLDER: z.preprocess(emptyToUndefined, z.string().trim().regex(/^[A-Za-z0-9_\-/]+$/, 'letters, digits, - _ / only').default('thara')),
  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,
  CLOUDINARY_FOLDER: z.preprocess(emptyToUndefined, z.string().trim().regex(/^[A-Za-z0-9_\-/]+$/, 'letters, digits, - _ / only').default('thara')),
  PUSH_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['expo', 'log']).optional()),
  EXPO_ACCESS_TOKEN: optionalString,
  SMS_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['widget', 'msg91', 'console']).optional()),
  MSG91_AUTH_KEY: optionalString,
  MSG91_TEMPLATE_ID: optionalString,
  // Deep links (task 3.12). Empty = association files are served empty (links open the web page only).
  IOS_APP_ID: optionalString,
  ANDROID_SHA256_FINGERPRINTS: optionalString,
  ANDROID_PACKAGE: z.preprocess(emptyToUndefined, z.string().trim().default('com.tharaboutique.app')),
  SENTRY_TRACES_SAMPLE_RATE: z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(1).default(0)),
});

function parseOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function urlProblem(name: string, value: string, opts: { httpsRequired: boolean; allowPath: boolean }): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${name} "${value}" is not a valid URL`;
  }
  const host = url.hostname;
  if (LOCAL_HOST.test(host) || PRIVATE_IP.test(host)) {
    return `${name} must be a public address in production (got host "${host}")`;
  }
  if (opts.httpsRequired && url.protocol !== 'https:') {
    return `${name} must use https in production`;
  }
  if (!opts.allowPath && url.pathname !== '/' && url.pathname !== '') {
    return `${name} must be an origin without a path (got "${url.pathname}")`;
  }
  return null;
}

/**
 * Validates the environment. Throws EnvValidationError listing EVERY problem at once.
 * Production (NODE_ENV=production, which staging also uses) is strict; development stays convenient.
 */
export function loadEnv(source: Record<string, string | undefined>) {
  const parsed = rawSchema.safeParse(source);
  const problems: string[] = [];

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join('.') || 'env'}: ${issue.message}`);
    }
    throw new EnvValidationError(problems);
  }

  const v = parsed.data;
  const isProduction = v.NODE_ENV === 'production';
  const appEnv: AppEnvironment = v.APP_ENV ?? (isProduction ? 'production' : v.NODE_ENV);
  const corsOrigins = parseOrigins(v.CORS_ORIGIN);
  const keyId = v.RAZORPAY_KEY_ID ?? '';

  // Mode and key prefix must agree in every environment (a live key in test mode, or the reverse, is a mistake).
  if (keyId) {
    if (v.PAYMENT_MODE === 'live' && keyId.startsWith('rzp_test_')) {
      problems.push('PAYMENT_MODE=live but RAZORPAY_KEY_ID is a test key (rzp_test_...)');
    }
    if (v.PAYMENT_MODE === 'test' && keyId.startsWith('rzp_live_')) {
      problems.push('RAZORPAY_KEY_ID is a LIVE key (rzp_live_...) but PAYMENT_MODE is not "live"; set PAYMENT_MODE=live on purpose');
    }
  }

  if (isProduction) {
    if (v.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be at least 32 characters in production');
    if (PLACEHOLDER_SECRET.test(v.JWT_SECRET)) problems.push('JWT_SECRET looks like a placeholder; generate a random one');

    if (!corsOrigins.length) {
      problems.push('CORS_ORIGIN is required in production (comma-separated https origins of the admin site)');
    }
    for (const origin of corsOrigins) {
      const problem = urlProblem('CORS_ORIGIN', origin, { httpsRequired: true, allowPath: false });
      if (problem) problems.push(problem);
    }

    if (!v.APP_PUBLIC_URL) {
      problems.push('APP_PUBLIC_URL is required in production (public https URL of this API)');
    } else {
      const problem = urlProblem('APP_PUBLIC_URL', v.APP_PUBLIC_URL, { httpsRequired: true, allowPath: true });
      if (problem) problems.push(problem);
    }

    if (!keyId) problems.push('RAZORPAY_KEY_ID is required in production');
    if (!v.RAZORPAY_KEY_SECRET) problems.push('RAZORPAY_KEY_SECRET is required in production');
    if (!v.RAZORPAY_WEBHOOK_SECRET) problems.push('RAZORPAY_WEBHOOK_SECRET is required in production');
    if (keyId && !/^rzp_(test|live)_/.test(keyId)) problems.push('RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_');

    if (!v.SMTP_HOST) problems.push('SMTP_HOST is required in production (password reset emails)');
    if (!v.SMTP_USER) problems.push('SMTP_USER is required in production');
    if (!v.SMTP_PASS) problems.push('SMTP_PASS is required in production');
  }

  // Images: production must use Cloudinary or R2 (local disk is lost on every deploy); each needs all its credentials.
  // R2 is never picked automatically: it is used only when STORAGE_PROVIDER=r2 is set.
  const hasCloudinaryKeys = Boolean(v.CLOUDINARY_CLOUD_NAME && v.CLOUDINARY_API_KEY && v.CLOUDINARY_API_SECRET);
  const storageProvider = v.STORAGE_PROVIDER ?? (isProduction || hasCloudinaryKeys ? 'cloudinary' : 'local');
  if (isProduction && storageProvider === 'local') {
    problems.push('STORAGE_PROVIDER=local is for development only; use cloudinary or r2 in production');
  }
  let r2PublicBaseUrl = '';
  if (storageProvider === 'r2') {
    const need = (name: 'R2_ACCOUNT_ID' | 'R2_ACCESS_KEY_ID' | 'R2_SECRET_ACCESS_KEY' | 'R2_BUCKET' | 'R2_PUBLIC_BASE_URL') => {
      if (!v[name]) problems.push(`${name} is required when STORAGE_PROVIDER=r2`);
    };
    need('R2_ACCOUNT_ID');
    need('R2_ACCESS_KEY_ID');
    need('R2_SECRET_ACCESS_KEY');
    need('R2_BUCKET');
    need('R2_PUBLIC_BASE_URL');
    if (v.R2_ACCOUNT_ID && !/^[0-9a-f]{32}$/i.test(v.R2_ACCOUNT_ID)) {
      problems.push('R2_ACCOUNT_ID must be the 32 character account id shown in the Cloudflare dashboard');
    }
    if (v.R2_BUCKET && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(v.R2_BUCKET)) {
      problems.push('R2_BUCKET must be a bucket name (3-63 lowercase letters, digits or -)');
    }
    if (v.R2_PUBLIC_BASE_URL) {
      try {
        const url = new URL(v.R2_PUBLIC_BASE_URL);
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !isProduction)) {
          problems.push(`R2_PUBLIC_BASE_URL must start with https://${isProduction ? '' : ' (http:// is allowed only outside production)'}`);
        } else if (url.search || url.hash) {
          problems.push('R2_PUBLIC_BASE_URL must not contain a query string or fragment');
        } else if (url.username || url.password) {
          problems.push('R2_PUBLIC_BASE_URL must not contain a username or password');
        } else {
          r2PublicBaseUrl = v.R2_PUBLIC_BASE_URL.replace(/\/+$/, '');
        }
      } catch {
        problems.push('R2_PUBLIC_BASE_URL must be a full URL such as https://images.example.com');
      }
    }
  }
  if (storageProvider === 'cloudinary') {
    if (!v.CLOUDINARY_CLOUD_NAME) problems.push('CLOUDINARY_CLOUD_NAME is required when STORAGE_PROVIDER=cloudinary');
    if (!v.CLOUDINARY_API_KEY) problems.push('CLOUDINARY_API_KEY is required when STORAGE_PROVIDER=cloudinary');
    if (!v.CLOUDINARY_API_SECRET) problems.push('CLOUDINARY_API_SECRET is required when STORAGE_PROVIDER=cloudinary');
  }

  // Phone login: the console SMS provider only prints codes, so production must never use it.
  const smsProvider = v.SMS_PROVIDER ?? (isProduction ? 'widget' : 'console');
  if (isProduction && smsProvider === 'console') {
    problems.push('SMS_PROVIDER=console is for development only; use widget or msg91 in production');
  }
  // widget: the app sends the OTP through MSG91 and the server only verifies the result (auth key, no template).
  // msg91: the server sends its own code through a DLT-approved template.
  if (smsProvider !== 'console' && !v.MSG91_AUTH_KEY) {
    problems.push(`MSG91_AUTH_KEY is required when SMS_PROVIDER=${smsProvider}`);
  }
  if (smsProvider === 'msg91') {
    if (!v.MSG91_TEMPLATE_ID) problems.push('MSG91_TEMPLATE_ID is required when SMS_PROVIDER=msg91');
  }

  if (v.SENTRY_DSN && !/^https:\/\/[^/\s]+\/\S+$/.test(v.SENTRY_DSN)) {
    problems.push('SENTRY_DSN must be a https DSN URL copied from the Sentry project settings');
  }

  if (problems.length) throw new EnvValidationError(problems);

  return {
    nodeEnv: v.NODE_ENV,
    appEnv,
    isProduction,
    port: v.PORT,
    databaseUrl: v.DATABASE_URL,
    jwtSecret: v.JWT_SECRET,
    jwtExpiresIn: v.JWT_EXPIRES_IN,
    corsOrigin: v.CORS_ORIGIN ?? 'http://localhost:5173',
    corsOrigins: corsOrigins.length ? corsOrigins : ['http://localhost:5173'],
    appPublicUrl: v.APP_PUBLIC_URL ?? `http://localhost:${v.PORT}`,
    trustProxy: v.TRUST_PROXY ?? (isProduction ? 1 : 0),
    paymentMode: v.PAYMENT_MODE as PaymentMode,
    razorpay: {
      keyId,
      keySecret: v.RAZORPAY_KEY_SECRET ?? '',
      merchantName: v.RAZORPAY_MERCHANT_NAME,
      webhookSecret: v.RAZORPAY_WEBHOOK_SECRET ?? '',
    },
    smtp: {
      host: v.SMTP_HOST ?? '',
      port: v.SMTP_PORT,
      user: v.SMTP_USER ?? '',
      pass: v.SMTP_PASS ?? '',
      from: v.SMTP_FROM,
    },
    appName: v.APP_NAME,
    ownerEmail: v.OWNER_EMAIL ?? '',
    storage: {
      provider: storageProvider as 'cloudinary' | 'r2' | 'local',
      r2: {
        accountId: v.R2_ACCOUNT_ID ?? '',
        accessKeyId: v.R2_ACCESS_KEY_ID ?? '',
        secretAccessKey: v.R2_SECRET_ACCESS_KEY ?? '',
        bucket: v.R2_BUCKET ?? '',
        publicBaseUrl: r2PublicBaseUrl,
        folder: v.R2_FOLDER,
      },
      cloudinary: {
        cloudName: v.CLOUDINARY_CLOUD_NAME ?? '',
        apiKey: v.CLOUDINARY_API_KEY ?? '',
        apiSecret: v.CLOUDINARY_API_SECRET ?? '',
        folder: v.CLOUDINARY_FOLDER,
      },
    },
    push: {
      // 'log' only prints a masked summary (development and tests; production defaults to expo); 'expo' sends through Expo's push service.
      provider: (v.PUSH_PROVIDER ?? (v.NODE_ENV === 'production' ? 'expo' : 'log')) as 'expo' | 'log',
      expoAccessToken: v.EXPO_ACCESS_TOKEN ?? '',
    },
    sms: {
      provider: smsProvider as 'widget' | 'msg91' | 'console',
      msg91AuthKey: v.MSG91_AUTH_KEY ?? '',
      msg91TemplateId: v.MSG91_TEMPLATE_ID ?? '',
    },
    links: {
      iosAppId: v.IOS_APP_ID ?? '',
      androidPackage: v.ANDROID_PACKAGE,
      androidSha256Fingerprints: (v.ANDROID_SHA256_FINGERPRINTS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    },
    logFormat: (v.LOG_FORMAT ?? (isProduction ? 'json' : 'pretty')) as 'json' | 'pretty',
    sentry: {
      dsn: v.SENTRY_DSN ?? '',
      // Release tag: explicit value, else the commit Render deployed.
      release: v.SENTRY_RELEASE ?? v.RENDER_GIT_COMMIT,
      tracesSampleRate: v.SENTRY_TRACES_SAMPLE_RATE,
    },
  };
}

export type Env = ReturnType<typeof loadEnv>;

/** Non-secret summary for the startup log. Never includes keys, passwords or connection strings. */
/** Reads `connection_limit` from the database URL (Prisma's pool size) without exposing any other part of it. */
export function poolSizeOf(databaseUrl: string): number | 'default' {
  try {
    const raw = new URL(databaseUrl).searchParams.get('connection_limit');
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 'default';
  } catch {
    return 'default';
  }
}

export function describeEnv(env: Env) {
  return {
    mode: env.nodeEnv,
    environment: env.appEnv,
    port: env.port,
    paymentMode: env.paymentMode,
    corsOrigins: env.corsOrigins,
    appPublicUrl: env.appPublicUrl,
    trustProxy: env.trustProxy,
    webhookConfigured: Boolean(env.razorpay.webhookSecret),
    razorpayConfigured: Boolean(env.razorpay.keyId && env.razorpay.keySecret),
    smtpConfigured: Boolean(env.smtp.host),
    storageProvider: env.storage.provider,
    pushProvider: env.push.provider,
    smsProvider: env.sms.provider,
    jwtExpiresIn: env.jwtExpiresIn,
    logFormat: env.logFormat,
    ownerEmailConfigured: Boolean(env.ownerEmail),
    sentryConfigured: Boolean(env.sentry.dsn),
    release: env.sentry.release ?? null,
    // Prisma's default pool is (CPU cores x 2 + 1); set connection_limit in DATABASE_URL to control it.
    dbPoolSize: poolSizeOf(env.databaseUrl),
  };
}
