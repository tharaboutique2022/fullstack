import * as Sentry from '@sentry/react';
import { scrubEvent } from '@ecomm/shared/scrub';

const dsn = import.meta.env.VITE_SENTRY_DSN;
export const appEnv = import.meta.env.VITE_APP_ENV ?? 'development';

/** Error tracking for the admin site. Off unless VITE_SENTRY_DSN is set at build time. */
export function initSentry(): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: appEnv,
    release: import.meta.env.VITE_RELEASE,
    tracesSampleRate: 0,
    // Never attach IP addresses or request bodies; strip emails, phones, tokens and payment data.
    beforeSend: (event) => scrubEvent(event as never) as typeof event,
    beforeBreadcrumb: (breadcrumb) => scrubEvent(breadcrumb as never) as typeof breadcrumb,
  });
}

export function captureTestError(): void {
  Sentry.captureException(new Error(`Deliberate Sentry test error from admin (${appEnv})`));
}

export { Sentry };
