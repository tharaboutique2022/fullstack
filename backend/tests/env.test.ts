import { describe, expect, it } from 'vitest';
import { describeEnv, EnvValidationError, loadEnv, poolSizeOf } from '../src/config/env.schema';
import { resolveSeedAdmin } from '../src/config/seedAdmin';

const strongSecret = 'k3Jx9vQ2mT7pL0aZ5nB8cD1eF4gH6iJ9wX2yU5rV8tS';
const prod = (over: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@db.internal:5432/app',
  JWT_SECRET: strongSecret,
  CORS_ORIGIN: 'https://admin.example-shop.in',
  APP_PUBLIC_URL: 'https://api.example-shop.in',
  PAYMENT_MODE: 'live',
  RAZORPAY_KEY_ID: 'rzp_live_abc123',
  RAZORPAY_KEY_SECRET: 'rzp-key-secret-value',
  RAZORPAY_WEBHOOK_SECRET: 'whsec-value-123456',
  SMTP_HOST: 'smtp.mail.test',
  SMTP_USER: 'mailer',
  SMTP_PASS: 'mailer-pass',
  CLOUDINARY_CLOUD_NAME: 'demo-cloud',
  CLOUDINARY_API_KEY: '123456789012345',
  CLOUDINARY_API_SECRET: 'cloudinary-secret-value',
  MSG91_AUTH_KEY: 'msg91-auth-key-value',
  MSG91_TEMPLATE_ID: 'template-123',
  ...over,
});
const problemsOf = (source: Record<string, string | undefined>) => {
  try {
    loadEnv(source);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return (error as EnvValidationError).problems.join('\n');
  }
  return '';
};

describe('loadEnv (production)', () => {
  it('accepts a complete, strong configuration', () => {
    const env = loadEnv(prod());
    expect(env.isProduction).toBe(true);
    expect(env.trustProxy).toBe(1);
    expect(env.paymentMode).toBe('live');
    expect(env.corsOrigins).toEqual(['https://admin.example-shop.in']);
  });

  it.each([
    ['a short JWT secret', { JWT_SECRET: 'short-but-random-1A' }, /JWT_SECRET must be at least 32/],
    ['a placeholder JWT secret', { JWT_SECRET: 'change-this-to-a-long-random-secret-please-ok' }, /placeholder/],
    ['missing CORS_ORIGIN', { CORS_ORIGIN: undefined }, /CORS_ORIGIN is required/],
    ['localhost CORS_ORIGIN', { CORS_ORIGIN: 'http://localhost:5173' }, /CORS_ORIGIN must be a public/],
    ['a plain http CORS origin', { CORS_ORIGIN: 'http://admin.example-shop.in' }, /CORS_ORIGIN must use https/],
    ['a private-IP APP_PUBLIC_URL', { APP_PUBLIC_URL: 'https://192.168.1.5:4000' }, /APP_PUBLIC_URL must be a public/],
    ['missing APP_PUBLIC_URL', { APP_PUBLIC_URL: undefined }, /APP_PUBLIC_URL is required/],
    ['an http APP_PUBLIC_URL', { APP_PUBLIC_URL: 'http://api.example-shop.in' }, /APP_PUBLIC_URL must use https/],
    ['missing Razorpay key id', { RAZORPAY_KEY_ID: undefined }, /RAZORPAY_KEY_ID is required/],
    ['missing Razorpay secret', { RAZORPAY_KEY_SECRET: '' }, /RAZORPAY_KEY_SECRET is required/],
    ['missing webhook secret', { RAZORPAY_WEBHOOK_SECRET: undefined }, /RAZORPAY_WEBHOOK_SECRET is required/],
    ['a test key in live mode', { RAZORPAY_KEY_ID: 'rzp_test_abc' }, /PAYMENT_MODE=live but RAZORPAY_KEY_ID is a test key/],
    ['a live key in test mode', { PAYMENT_MODE: 'test' }, /LIVE key/],
    ['missing SMTP host', { SMTP_HOST: undefined }, /SMTP_HOST is required/],
    ['missing SMTP password', { SMTP_PASS: undefined }, /SMTP_PASS is required/],
  ])('refuses %s', (_name, over, pattern) => {
    expect(problemsOf(prod(over as Record<string, string | undefined>))).toMatch(pattern);
  });

  it('lists every problem at once, and never echoes secret values', () => {
    const text = problemsOf(prod({ JWT_SECRET: 'weak', CORS_ORIGIN: undefined, SMTP_HOST: undefined, RAZORPAY_KEY_SECRET: 'super-secret-do-not-leak' }));
    expect(text).toMatch(/JWT_SECRET/);
    expect(text).toMatch(/CORS_ORIGIN/);
    expect(text).toMatch(/SMTP_HOST/);
    expect(text).not.toContain('weak');
    expect(text).not.toContain('super-secret-do-not-leak');
  });

  it('honours TRUST_PROXY and APP_ENV', () => {
    const env = loadEnv(prod({ TRUST_PROXY: '2', APP_ENV: 'staging' }));
    expect(env.trustProxy).toBe(2);
    expect(env.appEnv).toBe('staging');
  });
});

describe('loadEnv (development / test)', () => {
  const dev = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost:5432/x', JWT_SECRET: 'dev-secret' };

  it('stays convenient: defaults, empty Razorpay and SMTP are fine', () => {
    const env = loadEnv(dev);
    expect(env.isProduction).toBe(false);
    expect(env.trustProxy).toBe(0);
    expect(env.paymentMode).toBe('test');
    expect(env.jwtExpiresIn).toBe('30m');
    expect(env.corsOrigins).toEqual(['http://localhost:5173']);
    expect(env.razorpay.keyId).toBe('');
  });

  it('still requires DATABASE_URL and JWT_SECRET, and rejects a bad NODE_ENV', () => {
    expect(problemsOf({ NODE_ENV: 'development' })).toMatch(/DATABASE_URL/);
    expect(problemsOf({ ...dev, JWT_SECRET: '' })).toMatch(/JWT_SECRET/);
    expect(problemsOf({ ...dev, NODE_ENV: 'prod' })).toMatch(/NODE_ENV/);
  });

  it('rejects a mode/key mismatch even in development', () => {
    expect(problemsOf({ ...dev, PAYMENT_MODE: 'live', RAZORPAY_KEY_ID: 'rzp_test_x' })).toMatch(/test key/);
  });

  it('has no default admin credentials', () => {
    expect(loadEnv(dev)).not.toHaveProperty('admin');
  });
});

describe('describeEnv', () => {
  it('summarises config without any secret value', () => {
    const summary = JSON.stringify(describeEnv(loadEnv(prod())));
    expect(summary).toContain('"webhookConfigured":true');
    expect(summary).toContain('https://admin.example-shop.in');
    for (const secret of [strongSecret, 'rzp-key-secret-value', 'whsec-value-123456', 'mailer-pass', 'postgresql://']) {
      expect(summary).not.toContain(secret);
    }
  });
});

describe('poolSizeOf', () => {
  it('reads connection_limit and falls back to default', () => {
    expect(poolSizeOf('postgresql://u:p@h:5432/db?connection_limit=5&pool_timeout=20')).toBe(5);
    expect(poolSizeOf('postgresql://u:p@h:5432/db')).toBe('default');
    expect(poolSizeOf('postgresql://u:p@h:5432/db?connection_limit=abc')).toBe('default');
    expect(poolSizeOf('not a url')).toBe('default');
  });

  it('is reported in the startup summary without leaking the URL', () => {
    const summary = describeEnv(loadEnv(prod({ DATABASE_URL: 'postgresql://u:topsecret@db.internal:5432/app?connection_limit=7' })));
    expect(summary.dbPoolSize).toBe(7);
    expect(JSON.stringify(summary)).not.toContain('topsecret');
  });
});

describe('resolveSeedAdmin', () => {
  it('has no defaults', () => {
    expect(() => resolveSeedAdmin({})).toThrow(/ADMIN_EMAIL is required[\s\S]*ADMIN_PASSWORD is required/);
  });

  it('needs 12+ characters in production and a real address', () => {
    expect(() => resolveSeedAdmin({ NODE_ENV: 'production', ADMIN_EMAIL: 'owner@shop.in', ADMIN_PASSWORD: 'short-pass1' })).toThrow(/at least 12/);
    expect(() => resolveSeedAdmin({ NODE_ENV: 'production', ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'long-enough-password' })).toThrow(/real address/);
    expect(resolveSeedAdmin({ NODE_ENV: 'production', ADMIN_EMAIL: 'Owner@Shop.in', ADMIN_PASSWORD: 'long-enough-password' })).toEqual({
      email: 'owner@shop.in',
      password: 'long-enough-password',
      name: 'Admin',
    });
  });

  it('allows 8+ characters outside production', () => {
    expect(resolveSeedAdmin({ ADMIN_EMAIL: 'dev@shop.in', ADMIN_PASSWORD: 'devpass88' }).email).toBe('dev@shop.in');
    expect(() => resolveSeedAdmin({ ADMIN_EMAIL: 'dev@shop.in', ADMIN_PASSWORD: 'short' })).toThrow(/at least 8/);
  });

  it('never includes the password in an error message', () => {
    try {
      resolveSeedAdmin({ NODE_ENV: 'production', ADMIN_EMAIL: 'owner@shop.in', ADMIN_PASSWORD: 'tooshort1' });
    } catch (error) {
      expect(String(error)).not.toContain('tooshort1');
    }
  });
});

describe('image storage settings', () => {
  const dev = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost:5432/app', JWT_SECRET: 'dev-secret' };

  it('defaults to local disk in development and to cloudinary in production', () => {
    expect(loadEnv(dev).storage.provider).toBe('local');
    expect(loadEnv(prod()).storage.provider).toBe('cloudinary');
  });

  it('refuses STORAGE_PROVIDER=local in production', () => {
    expect(problemsOf(prod({ STORAGE_PROVIDER: 'local' }))).toContain('STORAGE_PROVIDER=local');
  });

  it('requires all three Cloudinary credentials when cloudinary is used', () => {
    const text = problemsOf(prod({ CLOUDINARY_CLOUD_NAME: undefined, CLOUDINARY_API_KEY: undefined, CLOUDINARY_API_SECRET: undefined }));
    expect(text).toContain('CLOUDINARY_CLOUD_NAME');
    expect(text).toContain('CLOUDINARY_API_KEY');
    expect(text).toContain('CLOUDINARY_API_SECRET');
    expect(problemsOf({ ...dev, STORAGE_PROVIDER: 'cloudinary' })).toContain('CLOUDINARY_CLOUD_NAME');
  });

  it('never shows credentials in the startup summary', () => {
    const summary = JSON.stringify(describeEnv(loadEnv(prod())));
    expect(summary).not.toContain('cloudinary-secret-value');
    expect(summary).not.toContain('123456789012345');
  });

  describe('r2', () => {
    const r2 = {
      STORAGE_PROVIDER: 'r2',
      R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
      R2_ACCESS_KEY_ID: 'r2-access-key-id',
      R2_SECRET_ACCESS_KEY: 'r2-secret-access-key-value',
      R2_BUCKET: 'thara-images',
      R2_PUBLIC_BASE_URL: 'https://images.example-shop.in/',
    };
    const noCloudinary = { CLOUDINARY_CLOUD_NAME: undefined, CLOUDINARY_API_KEY: undefined, CLOUDINARY_API_SECRET: undefined };

    it('is accepted in production without Cloudinary keys and trims the public URL', () => {
      const env = loadEnv(prod({ ...noCloudinary, ...r2 }));
      expect(env.storage.provider).toBe('r2');
      expect(env.storage.r2).toMatchObject({
        accountId: r2.R2_ACCOUNT_ID,
        bucket: 'thara-images',
        publicBaseUrl: 'https://images.example-shop.in',
        folder: 'thara',
      });
    });

    it('is only used when STORAGE_PROVIDER=r2 is set, even if R2 keys exist', () => {
      const { STORAGE_PROVIDER: _ignored, ...keysOnly } = r2;
      expect(loadEnv(prod(keysOnly)).storage.provider).toBe('cloudinary');
      expect(loadEnv({ ...dev, ...keysOnly }).storage.provider).toBe('local');
    });

    it('still refuses local in production and names both allowed providers', () => {
      const text = problemsOf(prod({ STORAGE_PROVIDER: 'local' }));
      expect(text).toContain('cloudinary or r2');
    });

    it.each(['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL'])(
      'requires %s when r2 is selected',
      (name) => {
        expect(problemsOf(prod({ ...noCloudinary, ...r2, [name]: undefined }))).toContain(`${name} is required when STORAGE_PROVIDER=r2`);
        expect(problemsOf({ ...dev, ...r2, [name]: '' })).toContain(name);
      }
    );

    it('does not ask for R2 settings when another provider is used', () => {
      expect(problemsOf(prod())).not.toContain('R2_');
    });

    it('checks the account id, bucket name and public URL', () => {
      expect(problemsOf(prod({ ...noCloudinary, ...r2, R2_ACCOUNT_ID: 'not-an-account-id' }))).toContain('R2_ACCOUNT_ID must be');
      expect(problemsOf(prod({ ...noCloudinary, ...r2, R2_BUCKET: 'Bad Bucket' }))).toContain('R2_BUCKET must be');
      expect(problemsOf(prod({ ...noCloudinary, ...r2, R2_PUBLIC_BASE_URL: 'images.example-shop.in' }))).toContain('R2_PUBLIC_BASE_URL must be a full URL');
      expect(problemsOf(prod({ ...noCloudinary, ...r2, R2_PUBLIC_BASE_URL: 'http://images.example-shop.in' }))).toContain('must start with https://');
      expect(problemsOf(prod({ ...noCloudinary, ...r2, R2_PUBLIC_BASE_URL: 'https://images.example-shop.in/?x=1' }))).toContain('query string');
      // Plain http is fine on a developer machine.
      expect(problemsOf({ ...dev, ...r2, R2_PUBLIC_BASE_URL: 'http://localhost:8787' })).toBe('');
    });

    it('checks R2_FOLDER like the Cloudinary folder', () => {
      expect(loadEnv({ ...dev, ...r2, R2_FOLDER: 'shop/images' }).storage.r2.folder).toBe('shop/images');
      expect(problemsOf({ ...dev, ...r2, R2_FOLDER: 'bad folder!' })).toContain('R2_FOLDER');
    });

    it('never shows R2 credentials in the startup summary', () => {
      const summary = JSON.stringify(describeEnv(loadEnv(prod({ ...noCloudinary, ...r2 }))));
      expect(summary).not.toContain('r2-secret-access-key-value');
      expect(summary).not.toContain('r2-access-key-id');
      expect(summary).not.toContain(r2.R2_ACCOUNT_ID);
    });
  });
});

describe('push provider (task 3.2)', () => {
  const dev = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost/db', JWT_SECRET: 'x' };
  it('defaults to log in development and expo elsewhere, and can be set', () => {
    expect(loadEnv(dev).push.provider).toBe('log');
    expect(loadEnv(prod()).push.provider).toBe('expo');
    expect(loadEnv({ ...dev, NODE_ENV: 'test' }).push.provider).toBe('log');
    expect(loadEnv({ ...dev, PUSH_PROVIDER: 'expo' }).push.provider).toBe('expo');
    expect(problemsOf({ ...dev, PUSH_PROVIDER: 'sms' })).toMatch(/PUSH_PROVIDER/);
  });
  it('never puts the Expo access token in the startup summary', () => {
    const summary = JSON.stringify(describeEnv(loadEnv({ ...dev, EXPO_ACCESS_TOKEN: 'secret-expo-token' })));
    expect(summary).not.toContain('secret-expo-token');
  });
});
