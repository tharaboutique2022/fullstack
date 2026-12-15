import * as Sentry from '@sentry/react-native';
import { scrubEvent } from '@ecomm/shared/scrub';

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
export const appEnv = process.env.EXPO_PUBLIC_APP_ENV ?? 'development';

/** Error tracking. Off unless EXPO_PUBLIC_SENTRY_DSN is set (the DSN is public by design, so it may live in eas.json). */
export function initSentry(): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: appEnv,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    // Strip emails, phones, tokens and payment data from every event and breadcrumb before it leaves the device.
    beforeSend: (event) => scrubEvent(event as never) as typeof event,
    beforeBreadcrumb: (breadcrumb) => scrubEvent(breadcrumb as never) as typeof breadcrumb,
  });
}

export function captureTestError(): void {
  Sentry.captureException(new Error(`Deliberate Sentry test error from mobile (${appEnv})`));
}

export { Sentry };
