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
