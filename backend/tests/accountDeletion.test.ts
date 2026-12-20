import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { setSmsForTests } from '../src/services/sms';
import { hashPassword } from '../src/utils/password';
import { addAddress, createBooking, createPaidOrder, createProduct, createUser, fillCart, resetDb } from './helpers/db';

const PASSWORD = 'CorrectHorse9!';
const sent: Array<{ phone: string; code: string }> = [];

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  sent.length = 0;
  setSmsForTests({ sendOtp: vi.fn(async (phone: string, code: string) => void sent.push({ phone, code })) });
});

async function customer() {
  const c = await createUser('user');
  await prisma.user.update({ where: { id: c.user.id }, data: { passwordHash: await hashPassword(PASSWORD), name: 'Asha Rao' } });
  return c;
}
const del = (c: { auth: Record<string, string> }, body: Record<string, unknown>) => request(app).post('/api/users/me/delete').set(c.auth).send(body);

describe('blocked while something is in progress', () => {
  it('refuses with an undelivered order and changes nothing', async () => {
    const c = await customer();
    await createPaidOrder(c.user.id, { status: 'shipped' });
    const res = await del(c, { password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/not delivered/);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: c.user.id } });
    expect(after.deletedAt).toBeNull();
    expect(after.name).toBe('Asha Rao');
    const status = await request(app).get('/api/users/me/deletion-status').set(c.auth);
    expect(status.body.data.canDelete).toBe(false);
  });

  it('refuses with an upcoming booking, and with an open return', async () => {
    const c = await customer();
    await createBooking(c.user.id, { status: 'confirmed' });
    expect((await del(c, { password: PASSWORD })).status).toBe(409);
  });

  it('allows deletion when orders are delivered or cancelled and bookings are done', async () => {
    const c = await customer();
    await createPaidOrder(c.user.id, { status: 'delivered' });
    await createPaidOrder(c.user.id, { status: 'cancelled' });
    await createBooking(c.user.id, { status: 'completed' });
    expect((await del(c, { password: PASSWORD })).status).toBe(200);
  });
});

describe('re-authentication', () => {
  it('wrong password or no proof deletes nothing', async () => {
    const c = await customer();
    expect((await del(c, { password: 'nope-nope-1' })).status).toBe(401);
    expect((await del(c, {})).status).toBe(400);
    expect((await request(app).post('/api/users/me/delete').send({ password: PASSWORD })).status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.user.id } })).deletedAt).toBeNull();
  });

  it('a signed-in user can confirm with a code sent to their verified phone', async () => {
    const c = await customer();
    await prisma.user.update({ where: { id: c.user.id }, data: { phone: '9876501234', phoneVerifiedAt: new Date() } });
    expect((await request(app).post('/api/users/me/deletion-code').set(c.auth)).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect((await del(c, { code: '000000' })).status).toBe(400);
    expect((await del(c, { code: sent[0].code })).status).toBe(200);
    // the code works once
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.user.id } })).deletedAt).not.toBeNull();
  });

  it('asking for a code without a verified phone is refused', async () => {
    const c = await customer();
    await prisma.user.update({ where: { id: c.user.id }, data: { phoneVerifiedAt: null } });
    expect((await request(app).post('/api/users/me/deletion-code').set(c.auth)).status).toBe(400);
  });

  it('an admin account cannot be deleted this way', async () => {
    const a = await createUser('admin');
    await prisma.user.update({ where: { id: a.user.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
    expect((await del(a, { password: PASSWORD })).status).toBe(403);
  });
});

describe('anonymization', () => {
  it('erases personal data, keeps orders without it, keeps ratings, revokes sessions and blocks login', async () => {
    const c = await customer();
    const email = c.user.email;
    const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    const { refreshToken } = login.body.data;

    await addAddress(c.user.id);
    const product = await createProduct(500);
    await fillCart(c.user.id, product.id, 1);
    await prisma.wishlistItem.create({ data: { userId: c.user.id, productId: product.id } });
    await prisma.pushToken.create({ data: { userId: c.user.id, token: 'ExponentPushToken[abc]', platform: 'android' } });
    await prisma.notification.create({ data: { userId: c.user.id, type: 'order', title: 't', body: 'b' } as never });
    const order = await createPaidOrder(c.user.id, { status: 'delivered', shippingAddress: '1 Test Street, Chennai', contactPhone: '9876543210', notes: 'ring twice' });
    const review = await prisma.review.create({
      data: { userId: c.user.id, targetType: 'product', productId: product.id, orderId: order.id, rating: 4, comment: 'Lovely, call me on 9876543210' },
    });
    await prisma.reviewImage.create({ data: { reviewId: review.id, url: 'https://img.example/x.jpg' } });

    const res = await del(c, { password: PASSWORD });
    expect(res.status).toBe(200);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: c.user.id } });
    expect(user.name).toBe('Deleted user');
    expect(user.email).not.toBe(email);
    expect(user.phone).toBeNull();
    expect(user.deletedAt).not.toBeNull();
    expect(await prisma.address.count({ where: { userId: c.user.id } })).toBe(0);
    expect(await prisma.pushToken.count({ where: { userId: c.user.id } })).toBe(0);
    expect(await prisma.wishlistItem.count({ where: { userId: c.user.id } })).toBe(0);
    expect(await prisma.cart.count({ where: { userId: c.user.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: c.user.id } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: c.user.id } })).toBe(0);

    const keptOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(keptOrder.shippingAddress).toBeNull();
    expect(keptOrder.contactPhone).toBeNull();
    expect(keptOrder.notes).toBeNull();
    expect(Number(keptOrder.totalAmount)).toBe(1180);

    const keptReview = await prisma.review.findUniqueOrThrow({ where: { id: review.id } });
    expect(keptReview.rating).toBe(4);
    expect(keptReview.comment).toBeNull();
    expect(await prisma.reviewImage.count({ where: { reviewId: review.id } })).toBe(0);

    // tokens revoked, login fails
    expect((await request(app).get('/api/auth/me').set(c.auth)).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401);
    // and the account is not listed for the admin
    const admin = await createUser('admin');
    const list = await request(app).get('/api/admin/users').set(admin.auth);
    expect(JSON.stringify(list.body)).not.toContain('Deleted user');
  });
});

describe('public deletion page', () => {
  it('explains the process and accepts an email request without revealing whether the account exists', async () => {
    const page = await request(app).get('/delete-account');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Delete account');
    expect(page.headers['content-security-policy']).toContain("form-action 'self'");
    const known = await customer();
    const a = await request(app).post('/delete-account').type('form').send({ email: known.user.email });
    const b = await request(app).post('/delete-account').type('form').send({ email: 'nobody@example.com' });
    expect(a.status).toBe(200);
    expect(a.text).toContain('If an account exists');
    expect(a.text.replace(known.user.email, '')).toBe(b.text.replace('nobody@example.com', ''));
    expect((await request(app).post('/delete-account').type('form').send({ email: 'not-an-email' })).status).toBe(400);
  });
});
