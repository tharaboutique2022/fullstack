import type { Request, RequestHandler, Response } from 'express';
import rateLimit, { MemoryStore, type Options } from 'express-rate-limit';
import { sendError } from '../utils/apiResponse';

/**
 * Rate limiting.
 *
 * NOTE: the store is in memory, so limits are per process. That is correct for a single
 * instance (our Render setup). If the API is ever scaled to several instances, swap
 * `createStore()` for a shared store (for example Redis) or each instance will allow its own quota.
 * See docs/DEPLOYMENT.md.
 */
const WINDOW_MS = 15 * 60 * 1000;

const stores: MemoryStore[] = [];
function createStore(): MemoryStore {
  const store = new MemoryStore();
  stores.push(store);
  return store;
}

/** Test helper: forget every counter. */
export function resetRateLimits(): void {
  for (const store of stores) store.resetAll();
}

function onLimit(message: string) {
  return (req: Request, res: Response) => {
    const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const seconds = resetTime ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : Math.ceil(WINDOW_MS / 1000);
    res.setHeader('Retry-After', String(seconds));
    sendError(res, message, 429, 'TOO_MANY_REQUESTS');
  };
}

function build(options: Partial<Options> & { limit: number; message: string }): RequestHandler {
  const { message, ...rest } = options;
  return rateLimit({
    windowMs: WINDOW_MS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: createStore(),
    handler: onLimit(message),
    ...rest,
  });
}

/** 300 requests / 15 min / IP across the whole API. */
export const globalLimiter = build({
  limit: 300,
  message: 'Too many requests. Please slow down and try again later.',
});

/** 20 requests / 15 min / IP on auth routes. */
export const authLimiter = build({
  limit: 20,
  message: 'Too many attempts. Please try again later.',
});

export function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * 10 FAILED logins / 15 min per account (normalized email). Successful logins are not counted,
 * so a real user is not locked out by their own good logins; an attacker rotating IPs still is stopped.
 */
export const failedLoginLimiter = build({
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `login:${normalizeEmail(req.body?.email) || 'unknown'}`,
  message: 'Too many failed login attempts for this account. Please try again later.',
});

/** 30 requests / 15 min per signed-in user. Mount after `authenticate`. */
export const userActionLimiter = build({
  limit: 30,
  keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
  message: 'Too many requests. Please try again later.',
});

/** Admin uploads: 120 per 15 min per admin (an admin adding a product gallery uploads in bursts). */
export const adminMediaLimiter = build({
  limit: 120,
  keyGenerator: (req) => `media-admin:${req.user?.id ?? 'anonymous'}`,
  message: 'Too many uploads. Please try again later.',
});

/** Customer uploads (review and return photos): 20 per hour per user. */
export const customerMediaLimiter = build({
  limit: 20,
  windowMs: 60 * 60 * 1000,
  keyGenerator: (req) => `media-user:${req.user?.id ?? 'anonymous'}`,
  message: 'You have uploaded too many photos. Please try again in a while.',
});

/** Push token register/unregister: 30 per 15 min per user (the app registers once per login). */
export const pushTokenLimiter = build({
  limit: 30,
  keyGenerator: (req) => `push-token:${req.user?.id ?? 'anonymous'}`,
  message: 'Too many requests. Please try again later.',
});

/** Phone-code requests: 10 per 15 min per IP (per-number limits live in the OTP service). */
export const otpRequestLimiter = build({
  limit: 10,
  message: 'Too many code requests. Please try again later.',
});

/** Phone-code checks: 30 per 15 min per IP (each code also locks after 5 wrong tries). */
export const otpVerifyLimiter = build({
  limit: 30,
  message: 'Too many attempts. Please try again later.',
});
