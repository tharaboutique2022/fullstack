/**
 * Removes personal and payment data before anything leaves the app (Sentry events, breadcrumbs, logs).
 * Pure functions with no dependencies so the backend, admin and mobile all use the same rules.
 */

export const FILTERED = '[Filtered]';

/** Any object key matching this has its value replaced, whatever the value is. */
const SENSITIVE_KEY =
  /(pass(word)?|secret|token|authorization|cookie|otp|signature|cvv|card|email|phone|mobile|address|razorpay_|api[-_]?key|idempotency)/i;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UPI_ID = /[A-Za-z0-9._-]{2,}@[a-z]{2,}\b/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const RAZORPAY_KEY = /\brzp_(?:test|live)_[A-Za-z0-9]{6,}/g;
const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/g;
const PHONE = /(?<![\d.])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

export function scrubString(value: string): string {
  return value
    .replace(JWT, FILTERED)
    .replace(BEARER, `Bearer ${FILTERED}`)
    .replace(RAZORPAY_KEY, FILTERED)
    .replace(EMAIL, FILTERED)
    .replace(UPI_ID, FILTERED)
    .replace(CARD_NUMBER, FILTERED)
    .replace(PHONE, FILTERED);
}

export function scrubValue(value: unknown, key?: string, depth = 0): unknown {
  if (key && SENSITIVE_KEY.test(key)) return FILTERED;
  if (typeof value === 'string') return scrubString(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 8) return FILTERED;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, undefined, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = scrubValue(v, k, depth + 1);
  }
  return out;
}

interface EventLike {
  user?: { id?: string | number } & Record<string, unknown>;
  request?: {
    headers?: Record<string, unknown>;
    cookies?: unknown;
    data?: unknown;
    query_string?: unknown;
    url?: string;
  } & Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Sentry `beforeSend` / `beforeBreadcrumb` helper. Keeps the user id (to count affected users), drops everything
 * else about the user, never sends request bodies, cookies or credentials, and scrubs every remaining string.
 */
export function scrubEvent<T extends EventLike>(event: T): T {
  const copy: EventLike = { ...event };

  if (copy.user) copy.user = copy.user.id !== undefined ? { id: copy.user.id } : undefined;

  if (copy.request) {
    const { headers, url, method } = copy.request as { headers?: Record<string, unknown>; url?: string; method?: string };
    const safeHeaders: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(headers ?? {})) {
      if (/^(user-agent|content-type|accept|x-request-id)$/i.test(name)) safeHeaders[name] = value;
    }
    copy.request = {
      method,
      // Query strings can carry ids and tokens; keep only the path.
      url: typeof url === 'string' ? scrubString(url.split('?')[0]) : undefined,
      headers: safeHeaders,
    };
  }

  const { user, request, ...rest } = copy;
  const scrubbed = scrubValue(rest) as Record<string, unknown>;
  return { ...scrubbed, user, request } as T;
}
