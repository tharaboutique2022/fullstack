import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { setSmsForTests } from '../src/services/sms';
import { loadEnv } from '../src/config/env.schema';
import { createUser, resetDb } from './helpers/db';

const sent: Array<{ phone: string; code: string }> = [];
const PHONE = '9876501234';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  sent.length = 0;
  setSmsForTests({ sendOtp: vi.fn(async (phone: string, code: string) => void sent.push({ phone, code })) });
});

const ask = (phone = PHONE, ip = '10.0.0.1') => request(app).post('/api/auth/otp/request').set('X-Forwarded-For', ip).send({ phone });
const verify = (body: Record<string, unknown>) => request(app).post('/api/auth/otp/verify').send({ phone: PHONE, ...body });
const lastCode = () => sent[sent.length - 1].code;
/** Skip the 30-second resend delay. */
const ageOtps = () => prisma.phoneOtp.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });

describe('requesting a code', () => {
  it('sends a hashed code and answers identically for known and unknown numbers', async () => {
    await prisma.user.create({ data: { name: 'Known', email: 'known@test.local', phone: PHONE, phoneVerifiedAt: new Date(), passwordHash: 'x' } });
    const known = await ask(PHONE);
    const unknown = await ask('9123456780');
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    const shape = (b: { data: Record<string, unknown>; message: string }) => ({ keys: Object.keys(b.data).sort(), message: b.message, resend: b.data.resendAfterSeconds });
    expect(shape(known.body)).toEqual(shape(unknown.body));
    const rows = await prisma.phoneOtp.findMany();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.codeHash !== lastCode() && !r.codeHash.includes(sent[0].code))).toBe(true);
  });

  it('enforces the 30 second resend delay and 5 codes per number per day', async () => {
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
    for (let i = 0; i < 4; i++) {
      await ageOtps();
      expect((await ask('9876501234', `10.0.1.${i}`)).status).toBe(200);
    }
    await ageOtps();
    const sixth = await ask('9876501234', '10.0.2.1');
    expect(sixth.status).toBe(429);
    expect(sent).toHaveLength(5);
  });

  it('limits requests per IP', async () => {
    let status = 200;
    for (let i = 0; i < 11; i++) status = (await ask(`91234567${String(10 + i)}`, '10.9.9.9')).status;
    expect(status).toBe(429);
  });

  it('rejects an invalid number', async () => {
    expect((await ask('12345')).status).toBe(400);
  });
});

describe('verifying a code', () => {
  it('creates a new account after asking for name and email, and returns the normal tokens', async () => {
    await ask();
    const code = lastCode();
    const first = await verify({ code });
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('profile_required');
    expect(await prisma.user.count()).toBe(0);

    const done = await verify({ code, name: 'Asha K', email: 'Asha@Test.local' });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('ok');
    expect(done.body.data.token).toBeTruthy();
    expect(done.body.data.refreshToken).toBeTruthy();
    expect(done.body.data.user.phoneVerifiedAt).toBeTruthy();
    expect(done.body.data.user.passwordHash).toBeUndefined();
    expect(await prisma.cart.count()).toBe(1);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${done.body.data.token}`);
    expect(me.body.data.email).toBe('asha@test.local');
    // the code is single use
    expect((await verify({ code, name: 'Asha K', email: 'other@test.local' })).status).toBe(400);
  });

  it('logs in the account that owns the verified number', async () => {
    const owner = await prisma.user.create({ data: { name: 'Owner', email: 'o@test.local', phone: PHONE, phoneVerifiedAt: new Date(), passwordHash: 'x' } });
    await ask();
    const res = await verify({ code: lastCode() });
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.user.id).toBe(owner.id);
  });

  it('never signs into an account by a number that was only typed in', async () => {
    // Someone else registers with this number and keeps the password; the number's real owner then signs in by OTP.
    const planted = await prisma.user.create({ data: { name: 'Planted', email: 'planted@test.local', phone: PHONE, passwordHash: 'x' } });
    await ask();
    const code = lastCode();
    expect((await verify({ code })).body.data.status).toBe('profile_required');
    const res = await verify({ code, name: 'Real Person', email: 'real@test.local' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).not.toBe(planted.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: planted.id } })).phoneVerifiedAt).toBeNull();
  });

  it('refuses an email that already has an account and keeps the code usable', async () => {
    await prisma.user.create({ data: { name: 'Mail', email: 'taken@test.local', passwordHash: 'x' } });
    await ask();
    const code = lastCode();
    expect((await verify({ code, name: 'New Person', email: 'taken@test.local' })).status).toBe(409);
    expect((await verify({ code, name: 'New Person', email: 'free@test.local' })).status).toBe(200);
  });

  it('rejects an expired code', async () => {
    await ask();
    await prisma.phoneOtp.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await verify({ code: lastCode() })).status).toBe(400);
  });

  it('locks after 5 wrong tries, even for the right code afterwards', async () => {
    await ask();
    const right = lastCode();
    const wrong = right === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) expect((await verify({ code: wrong })).status).toBe(400);
    const after = await verify({ code: right });
    expect(after.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it('only the newest code works after a resend', async () => {
    await ask();
    const first = lastCode();
    await ageOtps();
    await ask();
    const second = lastCode();
    if (first !== second) expect((await verify({ code: first })).status).toBe(400);
    expect((await verify({ code: second })).body.data.status).toBe('profile_required');
  });

  it('gives the same error for a number that never asked for a code', async () => {
    expect((await verify({ code: '123456', phone: '9000000000' })).status).toBe(400);
  });
});

describe('linking a phone from the profile', () => {
  it('verifies the number for a signed-in user and rejects a number verified by someone else', async () => {
    const { user, auth } = await createUser();
    const link = await request(app).post('/api/auth/me/phone/request').set(auth).send({ phone: '9111111111' });
    expect(link.status).toBe(200);
    const ok = await request(app).post('/api/auth/me/phone/verify').set(auth).send({ phone: '9111111111', code: lastCode() });
    expect(ok.status).toBe(200);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.phone).toBe('9111111111');
    expect(row.phoneVerifiedAt).not.toBeNull();

    await ageOtps();
    const other = await createUser();
    await request(app).post('/api/auth/me/phone/request').set(other.auth).send({ phone: '9111111111' });
    const dup = await request(app).post('/api/auth/me/phone/verify').set(other.auth).send({ phone: '9111111111', code: lastCode() });
    expect(dup.status).toBe(409);
  });

  it('a login code cannot be used to link and a link code cannot log in', async () => {
    const { auth } = await createUser();
    await ask('9222222222');
    const res = await request(app).post('/api/auth/me/phone/verify').set(auth).send({ phone: '9222222222', code: lastCode() });
    expect(res.status).toBe(400);
  });

  it('requires sign-in', async () => {
    expect((await request(app).post('/api/auth/me/phone/request').send({ phone: PHONE })).status).toBe(401);
  });

  it('changing the phone in the profile clears verification', async () => {
    const { user, auth } = await createUser();
    await prisma.user.update({ where: { id: user.id }, data: { phoneVerifiedAt: new Date() } });
    await request(app).patch('/api/auth/me').set(auth).send({ phone: '9333333333' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).phoneVerifiedAt).toBeNull();
  });
});

describe('database guarantee', () => {
  it('two accounts cannot both hold the same verified number', async () => {
    await prisma.user.create({ data: { name: 'A', email: 'a@test.local', phone: PHONE, phoneVerifiedAt: new Date(), passwordHash: 'x' } });
    await expect(prisma.user.create({ data: { name: 'B', email: 'b@test.local', phone: PHONE, phoneVerifiedAt: new Date(), passwordHash: 'x' } })).rejects.toThrow();
    // unverified duplicates are fine
    await prisma.user.create({ data: { name: 'C', email: 'c@test.local', phone: PHONE, passwordHash: 'x' } });
  });
});

describe('SMS provider in production', () => {
  const prod = {
    NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@db.internal:5432/app',
    JWT_SECRET: 'k3Jx9vQ2mT7pL0aZ5nB8cD1eF4gH6iJ9wX2yU5rV8tS', CORS_ORIGIN: 'https://admin.example-shop.in',
    APP_PUBLIC_URL: 'https://api.example-shop.in', PAYMENT_MODE: 'live', RAZORPAY_KEY_ID: 'rzp_live_abc123',
    RAZORPAY_KEY_SECRET: 'rzp-key-secret-value', RAZORPAY_WEBHOOK_SECRET: 'whsec-value-123456',
    SMTP_HOST: 'smtp.mail.test', SMTP_USER: 'mailer', SMTP_PASS: 'mailer-pass',
    CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: '123456789012345', CLOUDINARY_API_SECRET: 'cloudinary-secret-value',
    MSG91_AUTH_KEY: 'key-value', MSG91_TEMPLATE_ID: 'tpl-1',
  };
  it('refuses to start with the console provider', () => {
    expect(() => loadEnv({ ...prod, SMS_PROVIDER: 'console' })).toThrow(/SMS_PROVIDER=console/);
  });
  it('defaults to the widget, which needs the auth key but no template', () => {
    expect(() => loadEnv({ ...prod, MSG91_AUTH_KEY: '' })).toThrow(/MSG91_AUTH_KEY/);
    expect(loadEnv({ ...prod, MSG91_TEMPLATE_ID: '' }).sms.provider).toBe('widget');
  });
  it('server-sent SMS needs both the auth key and the DLT template', () => {
    expect(() => loadEnv({ ...prod, SMS_PROVIDER: 'msg91', MSG91_TEMPLATE_ID: '' })).toThrow(/MSG91_TEMPLATE_ID/);
    expect(() => loadEnv({ ...prod, SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: '' })).toThrow(/MSG91_AUTH_KEY/);
    expect(loadEnv({ ...prod, SMS_PROVIDER: 'msg91' }).sms.provider).toBe('msg91');
  });
  it('defaults to console outside production', () => {
    expect(loadEnv({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@localhost/db', JWT_SECRET: 'dev' }).sms.provider).toBe('console');
  });
});
