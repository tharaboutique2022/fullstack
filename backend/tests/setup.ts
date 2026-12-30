import { resolveTestDatabaseUrl } from './helpers/testDb';

// Must run before any src module loads (src/config/env.ts calls dotenv, which never overrides these).
process.env.DATABASE_URL = resolveTestDatabaseUrl();
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';
process.env.RAZORPAY_KEY_ID = 'rzp_test_dummy';
process.env.RAZORPAY_KEY_SECRET = 'test_secret_dummy';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret';
process.env.LOG_LEVEL = 'error';
process.env.JWT_EXPIRES_IN = '30m';
process.env.OWNER_EMAIL = 'owner@test.local';

// backend/.env holds real service credentials. Blank them so a test run behaves like CI and can never
// email, text, push, upload or report anywhere. Empty counts as unset, and dotenv will not refill it.
for (const name of [
  'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS',
  'SMS_PROVIDER', 'MSG91_AUTH_KEY', 'MSG91_TEMPLATE_ID',
  'PUSH_PROVIDER', 'EXPO_ACCESS_TOKEN',
  'STORAGE_PROVIDER', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL',
  'SENTRY_DSN',
  'IOS_APP_ID', 'ANDROID_SHA256_FINGERPRINTS',
]) {
  process.env[name] = '';
}
