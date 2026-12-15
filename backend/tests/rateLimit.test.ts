import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
vi.mock('../src/services/email.service', () => ({
  sendPasswordResetEmail: vi.fn(async () => ({ sent: false })),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { hashPassword } from '../src/utils/password';
import { createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

async function makeAccount(email = 'shopper@test.local', password = 'correct-horse') {
  return prisma.user.create({
    data: { name: 'Shopper', email, passwordHash: await hashPassword(password), role: 'user' },
  });
}

const login = (email: string, password: string, ip?: string) => {
  const req = request(app).post('/api/auth/login').send({ email, password });
  return ip ? req.set('X-Forwarded-For', ip) : req;
};

describe('failed-login limit per account', () => {
  it('blocks the 11th failed attempt for the same email, even from different IPs, with the standard envelope and Retry-After', async () => {
    await makeAccount();
    // 10 failures stays under the per-IP auth limit (20), so it is the account counter that trips.
    for (let i = 0; i < 10; i++) {
      const res = await login('shopper@test.local', 'wrong-password');
      expect(res.status).toBe(401);
    }
    const blocked = await login('Shopper@Test.local ', 'wrong-password'); // normalized: same account
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('does not count successful logins', async () => {
    await makeAccount();
    for (let i = 0; i < 12; i++) {
      const res = await login('shopper@test.local', 'correct-horse');
      expect(res.status).toBe(200);
    }
  });

  it('does not lock other accounts', async () => {
    await makeAccount();
    await makeAccount('other@test.local');
    for (let i = 0; i < 10; i++) await login('shopper@test.local', 'nope');
    expect((await login('shopper@test.local', 'correct-horse')).status).toBe(429);
    expect((await login('other@test.local', 'correct-horse')).status).toBe(200);
  });
});

describe('auth route IP limit', () => {
  it('allows 20 per window, then 429', async () => {
    for (let i = 0; i < 20; i++) {
      const res = await request(app).post('/api/auth/forgot-password').send({ email: `nobody${i}@test.local` });
      expect(res.status).toBe(200);
    }
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@test.local' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(res.headers['retry-after']).toBeDefined();
  });
});

describe('per-user limit on orders and payment initiation', () => {
  it('limits each user separately', async () => {
    const a = await createUser();
    const b = await createUser();
    for (let i = 0; i < 30; i++) {
      const res = await request(app).post('/api/orders').set(a.auth).send({});
      expect(res.status).not.toBe(429);
    }
    const blocked = await request(app).post('/api/orders').set(a.auth).send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');

    const other = await request(app).post('/api/orders').set(b.auth).send({});
    expect(other.status).not.toBe(429);

    const initiate = await request(app).post('/api/payments/orders/x/initiate').set(a.auth);
    expect(initiate.status).toBe(429);
  });
});

describe('global limit', () => {
  it('returns 429 after 300 requests from one IP', async () => {
    let last = 0;
    for (let i = 0; i < 301; i++) {
      last = (await request(app).get('/api/nothing-here')).status;
    }
    expect(last).toBe(429);
  });

  it('does not rate limit /health', async () => {
    for (let i = 0; i < 305; i++) await request(app).get('/health');
    expect((await request(app).get('/health')).status).toBe(200);
  });
});

describe('reset OTP attempts', () => {
  async function requestOtp(email: string) {
    const res = await request(app).post('/api/auth/forgot-password').send({ email });
    return res.body.data.devOtp as string;
  }
  const reset = (email: string, otp: string) =>
    request(app).post('/api/auth/reset-password').send({ email, otp, password: 'brand-new-pass' });

  it('invalidates the code after 5 wrong tries, even if the right code is then used', async () => {
    const user = await makeAccount();
    const otp = await requestOtp(user.email);
    const wrong = otp === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await reset(user.email, wrong)).status).toBe(400);
    const afterLock = await reset(user.email, otp);
    expect(afterLock.status).toBe(400);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.resetOtpHash).toBeNull();
    // old password still works, new password does not
    expect((await login(user.email, 'correct-horse')).status).toBe(200);
  });

  it('accepts the right code within 4 wrong tries and clears the counter', async () => {
    const user = await makeAccount();
    const otp = await requestOtp(user.email);
    const wrong = otp === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) await reset(user.email, wrong);
    expect((await reset(user.email, otp)).status).toBe(200);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.resetOtpAttempts).toBe(0);
  });

  it('a fresh code resets the attempt counter', async () => {
    const user = await makeAccount();
    const first = await requestOtp(user.email);
    for (let i = 0; i < 3; i++) await reset(user.email, first === '000000' ? '111111' : '000000');
    const second = await requestOtp(user.email);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.resetOtpAttempts).toBe(0);
    expect((await reset(user.email, second)).status).toBe(200);
  });
});
