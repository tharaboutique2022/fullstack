import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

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
import { hashRefreshToken } from '../src/modules/auth/refreshToken.service';
import { hashPassword } from '../src/utils/password';
import { signToken } from '../src/utils/jwt';
import { resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

const PASSWORD = 'correct-horse';
async function account(role: 'user' | 'admin' = 'user', email = `${role}@test.local`) {
  return prisma.user.create({
    data: { name: 'T', email, passwordHash: await hashPassword(PASSWORD), role: role === 'admin' ? 'owner' : role },
  });
}
async function login(email: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.body.data as { token: string; refreshToken: string };
}
const refresh = (refreshToken: string) => request(app).post('/api/auth/refresh').send({ refreshToken });
const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

describe('access token', () => {
  it('lasts 30 minutes', async () => {
    await account();
    const { token } = await login('user@test.local');
    const decoded = jwt.decode(token) as { iat: number; exp: number };
    expect(decoded.exp - decoded.iat).toBe(30 * 60);
  });

  it('login and register return a refresh token, stored only as a hash', async () => {
    await account();
    const { refreshToken } = await login('user@test.local');
    expect(refreshToken.length).toBeGreaterThan(40);
    const rows = await prisma.refreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashRefreshToken(refreshToken));
    expect(JSON.stringify(rows)).not.toContain(refreshToken);

    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'New Person', email: 'new@test.local', password: 'secret123' });
    expect(reg.status).toBe(201);
    expect(reg.body.data.refreshToken).toBeTruthy();
  });

  it('rejects an access token whose version no longer matches the user', async () => {
    const user = await account();
    const old = signToken({ userId: user.id, role: 'user', tokenVersion: 0 });
    expect((await me(old)).status).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
    expect((await me(old)).status).toBe(401);
  });
});

describe('POST /api/auth/refresh', () => {
  it('rotates: new pair works, old refresh token is dead', async () => {
    await account();
    const first = await login('user@test.local');
    const res = await refresh(first.refreshToken);
    expect(res.status).toBe(200);
    const second = res.body.data as { token: string; refreshToken: string; user: { email: string } };
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.user.email).toBe('user@test.local');
    expect((await me(second.token)).status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('reuse of a spent token revokes the whole chain, including the newest token', async () => {
    await account();
    const first = await login('user@test.local');
    const second = (await refresh(first.refreshToken)).body.data;
    const third = (await refresh(second.refreshToken)).body.data;

    const replay = await refresh(first.refreshToken); // thief replays an old token
    expect(replay.status).toBe(401);
    expect((await refresh(third.refreshToken)).status).toBe(401); // legit holder is cut off too
    const live = await prisma.refreshToken.count({ where: { revokedAt: null, usedAt: null } });
    expect(live).toBe(0);
  });

  it('only one of two concurrent refreshes with the same token succeeds', async () => {
    await account();
    const { refreshToken } = await login('user@test.local');
    const results = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);
    const statuses = results.map((r) => r.status).sort();
    // Exactly one winner; the loser trips reuse detection (which also revokes the family).
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 401)).toHaveLength(1);
  });

  it('rejects unknown, malformed and expired tokens', async () => {
    await account();
    expect((await refresh('x'.repeat(64))).status).toBe(401);
    expect((await refresh('short')).status).toBe(400);
    const { refreshToken } = await login('user@test.local');
    await prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await refresh(refreshToken)).status).toBe(401);
  });

  it('refresh lifetime is 7 days for admins and 30 days for customers', async () => {
    await account('admin');
    await account('user');
    await login('admin@test.local');
    await login('user@test.local');
    const rows = await prisma.refreshToken.findMany({ include: { user: true } });
    const days = (r: (typeof rows)[number]) => Math.round((r.expiresAt.getTime() - r.createdAt.getTime()) / 86_400_000);
    expect(days(rows.find((r) => r.user.role === 'owner')!)).toBe(7);
    expect(days(rows.find((r) => r.user.role === 'user')!)).toBe(30);
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the session and never fails on unknown tokens', async () => {
    await account();
    const { refreshToken } = await login('user@test.local');
    const out = await request(app).post('/api/auth/logout').send({ refreshToken });
    expect(out.status).toBe(200);
    expect((await refresh(refreshToken)).status).toBe(401);
    const again = await request(app).post('/api/auth/logout').send({ refreshToken: 'y'.repeat(60) });
    expect(again.status).toBe(200);
  });

  it('only ends that device, not the others', async () => {
    await account();
    const a = await login('user@test.local');
    const b = await login('user@test.local');
    await request(app).post('/api/auth/logout').send({ refreshToken: a.refreshToken });
    expect((await refresh(b.refreshToken)).status).toBe(200);
  });
});

describe('password change and reset', () => {
  it('change password signs out other devices but returns a fresh session for this one', async () => {
    await account();
    const phone = await login('user@test.local');
    const laptop = await login('user@test.local');
    const res = await request(app)
      .patch('/api/auth/me/password')
      .set('Authorization', `Bearer ${phone.token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'another-pass-1' });
    expect(res.status).toBe(200);

    expect((await me(laptop.token)).status).toBe(401);
    expect((await refresh(laptop.refreshToken)).status).toBe(401);
    expect((await me(phone.token)).status).toBe(401);
    expect((await refresh(phone.refreshToken)).status).toBe(401);

    const fresh = res.body.data as { token: string; refreshToken: string };
    expect((await me(fresh.token)).status).toBe(200);
    expect((await refresh(fresh.refreshToken)).status).toBe(200);
  });

  it('reset password revokes every session', async () => {
    const user = await account();
    const session = await login('user@test.local');
    const otpRes = await request(app).post('/api/auth/forgot-password').send({ email: user.email });
    const otp = otpRes.body.data.devOtp as string;
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: user.email, otp, password: 'brand-new-pass' });
    expect(reset.status).toBe(200);
    expect((await me(session.token)).status).toBe(401);
    expect((await refresh(session.refreshToken)).status).toBe(401);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.tokenVersion).toBe(1);
  });
});
