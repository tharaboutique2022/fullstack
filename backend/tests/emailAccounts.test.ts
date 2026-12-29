import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { resetDb } from './helpers/db';

vi.mock('../src/services/email.service', () => ({
  sendPasswordResetEmail: vi.fn(async () => ({ sent: false })),
}));

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

const register = (email: string) =>
  request(app).post('/api/auth/register').send({ name: 'Person', email, password: 'secret123' });

describe('email identity', () => {
  it('stores emails in lowercase and refuses the same address in another case', async () => {
    const first = await register('Mixed.Case@Test.Local');
    expect(first.status).toBe(201);
    expect(first.body.data.user.email).toBe('mixed.case@test.local');
    expect((await register('MIXED.CASE@test.local')).status).toBe(409);
  });

  it('logs in whatever case is typed', async () => {
    await register('person@test.local');
    const res = await request(app).post('/api/auth/login').send({ email: ' Person@Test.Local ', password: 'secret123' });
    expect(res.status).toBe(200);
  });

  it('marks the email verified only after a reset code sent to it is used', async () => {
    await register('proof@test.local');
    const find = () => prisma.user.findUniqueOrThrow({ where: { email: 'proof@test.local' } });
    expect((await find()).emailVerifiedAt).toBeNull();
    const asked = await request(app).post('/api/auth/forgot-password').send({ email: 'Proof@test.local' });
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'proof@test.local', otp: asked.body.data.devOtp, password: 'newsecret123' });
    expect(res.status).toBe(200);
    expect((await find()).emailVerifiedAt).not.toBeNull();
  });

  const resetFor = async (email: string) => {
    const asked = await request(app).post('/api/auth/forgot-password').send({ email });
    return (otp: string = asked.body.data.devOtp) =>
      request(app).post('/api/auth/reset-password').send({ email, otp, password: 'newsecret123' });
  };
  const find = (email: string) => prisma.user.findUniqueOrThrow({ where: { email } });

  it('drops the verified number of whoever set up the account when the email owner first takes it', async () => {
    await prisma.user.create({
      data: { name: 'Planted', email: 'victim@test.local', phone: '9000000001', phoneVerifiedAt: new Date(), passwordHash: 'x' },
    });
    const reset = await resetFor('victim@test.local');
    expect((await reset()).status).toBe(200);
    expect((await find('victim@test.local')).phoneVerifiedAt).toBeNull();
  });

  it('keeps the number and the first verification date on later resets', async () => {
    const first = new Date('2026-01-01T00:00:00Z');
    await prisma.user.create({
      data: { name: 'Own', email: 'own@test.local', phone: '9000000002', phoneVerifiedAt: first, emailVerifiedAt: first, passwordHash: 'x' },
    });
    const reset = await resetFor('own@test.local');
    expect((await reset()).status).toBe(200);
    const row = await find('own@test.local');
    expect(row.phoneVerifiedAt).not.toBeNull();
    expect(row.emailVerifiedAt).toEqual(first);
  });

  it('does not verify the email on a wrong code', async () => {
    await register('wrong@test.local');
    const reset = await resetFor('wrong@test.local');
    expect((await reset('000000')).status).toBe(400);
    expect((await find('wrong@test.local')).emailVerifiedAt).toBeNull();
  });

  it('refuses a second account whose email differs only in case, at the database too', async () => {
    await register('dup@test.local');
    await expect(prisma.user.create({ data: { name: 'B', email: 'DUP@test.local', passwordHash: 'x' } })).rejects.toThrow();
  });
});
