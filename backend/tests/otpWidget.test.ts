import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { setOtpWidgetForTests, setSmsForTests } from '../src/services/sms';
import { Msg91Widget } from '../src/services/sms/msg91.widget';
import { AppError } from '../src/errors/AppError';
import { createUser, resetDb } from './helpers/db';

const PHONE = '9876501234';
const token = (name: string) => `header.${name}-access-token.signature`;

/** Stands in for MSG91: token -> verified number. Like MSG91, it verifies each token once. */
const issued = new Map<string, string>();
const verifyAccessToken = vi.fn(async (value: string) => {
  const phone = issued.get(value);
  if (!phone) throw AppError.badRequest('Phone verification failed. Request a new OTP.');
  issued.delete(value);
  return phone;
});
const issue = (name: string, phone = PHONE) => {
  issued.set(token(name), phone);
  return token(name);
};

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  issued.clear();
  verifyAccessToken.mockReset(); // also drops unused one-time values
  setOtpWidgetForTests({ verifyAccessToken });
  setSmsForTests(null);
});
afterEach(() => {
  setOtpWidgetForTests(null);
  vi.unstubAllGlobals();
});

const login = (body: Record<string, unknown>) => request(app).post('/api/auth/otp/widget').send(body);
const link = (auth: Record<string, string>, accessToken: string) =>
  request(app).post('/api/auth/me/phone/widget').set(auth).send({ accessToken });
const del = (auth: Record<string, string>, accessToken: string) =>
  request(app).post('/api/users/me/delete').set(auth).send({ accessToken });
const owner = (over: Record<string, unknown> = {}) =>
  prisma.user.create({ data: { name: 'Owner', email: 'o@test.local', phone: PHONE, phoneVerifiedAt: new Date(), passwordHash: 'x', ...over } });

describe('phone login with a widget token', () => {
  it('signs in the account that owns the verified number, once per token', async () => {
    const user = await owner();
    const accessToken = issue('a');
    const res = await login({ accessToken });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.user.id).toBe(user.id);
    expect(res.body.data.refreshToken).toBeTruthy();

    // Even if MSG91 accepted it again, we do not.
    issued.set(accessToken, PHONE);
    expect((await login({ accessToken })).status).toBe(400);
    expect(verifyAccessToken).toHaveBeenCalledTimes(1);
    const rows = await prisma.widgetToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].phone).toBeNull();
    expect(rows[0].tokenHash).not.toContain('access-token');
  });

  it('asks for name and email, then creates the account with the same token', async () => {
    const accessToken = issue('b');
    expect((await login({ accessToken })).body.data.status).toBe('profile_required');
    expect(await prisma.user.count()).toBe(0);
    const done = await login({ accessToken, name: 'Asha K', email: 'Asha@Test.local' });
    expect(done.status).toBe(200);
    expect(done.body.data.user).toMatchObject({ phone: PHONE, email: 'asha@test.local' });
    expect(done.body.data.user.phoneVerifiedAt).toBeTruthy();
    expect(verifyAccessToken).toHaveBeenCalledTimes(1);
    expect(await prisma.cart.count()).toBe(1);
    expect((await login({ accessToken })).status).toBe(400);
  });

  it('ignores a phone number sent by the client', async () => {
    const user = await owner();
    const res = await login({ accessToken: issue('c', '9123456780'), phone: PHONE });
    expect(res.body.data.status).toBe('profile_required');
    expect(res.body.data.user).toBeUndefined();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).phone).toBe(PHONE);
  });

  it('never signs into an account by a number that was only typed in', async () => {
    const planted = await owner({ phoneVerifiedAt: null });
    const accessToken = issue('d');
    expect((await login({ accessToken })).body.data.status).toBe('profile_required');
    const res = await login({ accessToken, name: 'Real Person', email: 'real@test.local' });
    expect(res.body.data.user.id).not.toBe(planted.id);
  });

  it('refuses an email that already has an account and keeps the token usable', async () => {
    await prisma.user.create({ data: { name: 'Mail', email: 'taken@test.local', passwordHash: 'x' } });
    const accessToken = issue('e');
    expect((await login({ accessToken, name: 'New Person', email: 'taken@test.local' })).status).toBe(409);
    expect((await login({ accessToken, name: 'New Person', email: 'free@test.local' })).status).toBe(200);
  });

  it('expires an unfinished sign-up', async () => {
    const accessToken = issue('f');
    await login({ accessToken });
    await prisma.widgetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await login({ accessToken, name: 'Late', email: 'late@test.local' })).status).toBe(400);
  });

  it('lets only one of two simultaneous uses of a token through', async () => {
    await owner();
    const accessToken = token('race');
    verifyAccessToken.mockResolvedValueOnce(PHONE).mockResolvedValueOnce(PHONE);
    const results = await Promise.all([login({ accessToken }), login({ accessToken })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('rejects a token MSG91 does not know, and a missing token', async () => {
    expect((await login({ accessToken: token('forged') })).status).toBe(400);
    expect((await login({ phone: PHONE })).status).toBe(400);
    expect(await prisma.widgetToken.count()).toBe(0);
  });

  it('is rate limited per IP', async () => {
    let status = 0;
    for (let i = 0; i < 31; i++) status = (await login({ accessToken: token(`x${i}`) })).status;
    expect(status).toBe(429);
    expect(verifyAccessToken).toHaveBeenCalledTimes(30);
  });
});

describe('linking a phone with a widget token', () => {
  it('requires sign-in, links the verified number, and rejects reuse', async () => {
    const { user, auth } = await createUser();
    const accessToken = issue('g', '9111111111');
    expect((await request(app).post('/api/auth/me/phone/widget').send({ accessToken })).status).toBe(401);
    expect((await link(auth, accessToken)).status).toBe(200);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.phone).toBe('9111111111');
    expect(row.phoneVerifiedAt).not.toBeNull();
    expect((await link(auth, accessToken)).status).toBe(400);
  });

  it('refuses a number verified on another account', async () => {
    await owner();
    const { auth } = await createUser();
    expect((await link(auth, issue('h'))).status).toBe(409);
  });

  it('a pending login token cannot be used by a signed-in user', async () => {
    const { auth } = await createUser();
    const accessToken = issue('i', '9222222222');
    await login({ accessToken });
    expect((await link(auth, accessToken)).status).toBe(400);
  });
});

describe('confirming account deletion with a widget token', () => {
  async function customer() {
    const c = await createUser();
    await prisma.user.update({ where: { id: c.user.id }, data: { phone: PHONE, phoneVerifiedAt: new Date() } });
    return c;
  }

  it('deletes with a token for the account number', async () => {
    const { user, auth } = await customer();
    expect((await del(auth, issue('j'))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).deletedAt).not.toBeNull();
    expect(await prisma.widgetToken.count({ where: { phone: { not: null } } })).toBe(0);
  });

  it('refuses a token for another number, or one already used to log in', async () => {
    const { user, auth } = await customer();
    expect((await del(auth, issue('k', '9123456780'))).status).toBe(400);
    const used = issue('l');
    expect((await login({ accessToken: used })).status).toBe(200);
    expect((await del(auth, used)).status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).deletedAt).toBeNull();
  });

  it('refuses when the account has no verified number', async () => {
    const { auth } = await createUser();
    expect((await del(auth, issue('m'))).status).toBe(400);
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });
});

describe('server-sent codes in widget mode', () => {
  const provider = env.sms.provider;
  afterEach(() => void (env.sms.provider = provider));

  it('are refused without storing anything', async () => {
    env.sms.provider = 'widget';
    const res = await request(app).post('/api/auth/otp/request').send({ phone: PHONE });
    expect(res.status).toBe(400);
    expect(await prisma.phoneOtp.count()).toBe(0);
  });
});

describe('MSG91 reply handling (no network)', () => {
  const reply = (body: unknown, status = 200) => {
    const fake = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fake);
    return fake;
  };
  const run = () => new Msg91Widget({ authKey: 'test-auth-key' }).verifyAccessToken(token('z'));

  it('posts the token with the auth key and returns the 10-digit number', async () => {
    const fake = reply({ type: 'success', message: '919876501234' });
    await expect(run()).resolves.toBe(PHONE);
    const [url, init] = fake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.msg91.com/api/v5/widget/verifyAccessToken');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ authkey: 'test-auth-key' });
    expect(JSON.parse(init.body as string)).toEqual({ 'access-token': token('z') });
  });

  it.each([
    ['an invalid token', { code: 701, type: 'error', message: 'invalid access-token' }],
    ['a used token', { code: 702, type: 'error', message: 'access-token already verified' }],
    ['a used token with the code as text', { code: '702', type: 'error', message: 'access-token already verified' }],
    ['success without a number', { type: 'success' }],
    ['an email identifier', { type: 'success', message: 'someone@example.com' }],
    ['a number outside India', { type: 'success', message: '14155550123' }],
    ['an error that carries a number', { code: 701, type: 'error', message: '919876501234' }],
  ])('refuses %s', async (_name, body) => {
    reply(body);
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
  });

  it('answers 503 for an error that is not about the token, such as a refused auth key', async () => {
    reply({ code: 401, type: 'error', message: 'Unauthorized' });
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
  });

  it('answers 503 when MSG91 cannot be reached or answers with garbage', async () => {
    reply({}, 500);
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>')));
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
  });

  it('is off (503) without an auth key', async () => {
    setOtpWidgetForTests(null);
    expect((await login({ accessToken: token('n') })).status).toBe(503);
  });
});
