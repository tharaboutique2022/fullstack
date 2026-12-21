import * as Sentry from '@sentry/node';
import { scrubEvent } from '@ecomm/shared';
import { env } from '../config/env';
import { logger } from '../utils/logger';

let enabled = false;

/**
 * Error tracking. Does nothing unless SENTRY_DSN is set, so local development and tests never send anything.
 * Must be called before the app is created (see server.ts) so Sentry can instrument Express and HTTP.
 */
export function initSentry(): boolean {
  if (enabled || !env.sentry.dsn) return enabled;

  Sentry.init({
    dsn: env.sentry.dsn,
    environment: env.appEnv, // staging and production both run NODE_ENV=production, so use APP_ENV
    release: env.sentry.release,
    tracesSampleRate: env.sentry.tracesSampleRate,
    // Every event and breadcrumb passes through the shared scrubber: no emails, phones, tokens or payment data.
    beforeSend: (event) => scrubEvent(event as never) as typeof event,
    beforeBreadcrumb: (breadcrumb) => scrubEvent(breadcrumb as never) as typeof breadcrumb,
  });
  enabled = true;
  return true;
}

export function isSentryEnabled(): boolean {
  return enabled;
}

export type ErrorArea = 'http' | 'webhook' | 'refund' | 'expiry' | 'reconciliation' | 'process' | 'email' | 'media' | 'push' | 'notification' | 'audit';

/**
 * Logs an error and reports it to Sentry with an `area` tag. Alert rules are written against these tags
 * (see docs/RUNBOOK.md): area:webhook, area:refund, area:expiry, area:reconciliation, and any level:error spike.
 */
export function reportError(
  error: unknown,
  context: { area: ErrorArea; requestId?: string; userId?: string; extra?: Record<string, unknown> }
): void {
  logger.error(`[${context.area}] ${error instanceof Error ? error.message : String(error)}`, {
    requestId: context.requestId,
    userId: context.userId,
    ...context.extra,
  });
  if (!enabled) return;
  Sentry.withScope((scope) => {
    scope.setTag('area', context.area);
    if (context.requestId) scope.setTag('requestId', context.requestId);
    if (context.userId) scope.setUser({ id: context.userId }); // id only, never email
    if (context.extra) scope.setContext('details', context.extra);
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)));
  });
}

export async function flushSentry(timeoutMs = 2000): Promise<void> {
  if (!enabled) return;
  try {
    await Sentry.flush(timeoutMs);
  } catch {
    // never block shutdown on telemetry
  }
}
