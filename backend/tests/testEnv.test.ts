import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env';

describe('test environment', () => {
  it('uses no real service from backend/.env', () => {
    expect(env.smtp).toMatchObject({ host: '', user: '', pass: '' });
    expect(env.sms).toMatchObject({ provider: 'console', msg91AuthKey: '' });
    expect(env.push).toMatchObject({ provider: 'log', expoAccessToken: '' });
    expect(env.storage.provider).toBe('local');
    expect(env.storage.cloudinary.apiSecret).toBe('');
    expect(env.storage.r2.secretAccessKey).toBe('');
    expect(env.sentry.dsn).toBe('');
  });
});
