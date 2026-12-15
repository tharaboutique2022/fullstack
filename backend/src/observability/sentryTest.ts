/**
 * `npm run sentry:test --workspace=backend` sends one deliberate error to Sentry using the current environment's
 * SENTRY_DSN / APP_ENV, so you can confirm it arrives tagged with the right environment.
 */
import { env } from '../config/env';
import { flushSentry, initSentry, reportError } from './sentry';

async function main() {
  if (!initSentry()) {
    console.error('SENTRY_DSN is not set: nothing to test.');
    process.exit(1);
  }
  reportError(new Error(`Deliberate Sentry test error from backend (${env.appEnv})`), { area: 'http' });
  await flushSentry(5000);
  console.log(`Sent a test error with environment "${env.appEnv}". Check the Sentry issue list.`);
}

void main();
