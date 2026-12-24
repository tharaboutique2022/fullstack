import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { addAddress, createCoupon, createProduct, createUser, fillCart, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function customer() {
  const c = await createUser();
  await addAddress(c.user.id);
  return c;
}

async function place(c: Awaited<ReturnType<typeof customer>>, productId: string, couponCode?: string) {
  await fillCart(c.user.id, productId, 1);
  return request(app)
    .post('/api/orders')
    .set(c.auth)
    .send({ contactPhone: '9876543210', paymentMethod: 'online', couponCode });
}

describe('coupon redemption (task 1.9)', () => {
  it('applies the discount, records a redemption and counts the use', async () => {
    const c = await customer();
    const product = await createProduct(500);
    const coupon = await createCoupon({ maxUses: 5 });

    const res = await place(c, product.id, coupon.code);
    expect(res.status).toBeLessThan(300);
    expect(res.body.data.order.discount).toBe('50.00');

    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(1);
    expect(await prisma.couponRedemption.count({ where: { couponId: coupon.id, userId: c.user.id } })).toBe(1);
  });

  it('with maxUses = 1, two parallel orders cannot both use the coupon', async () => {
    const a = await customer();
    const b = await customer();
    const product = await createProduct(500);
    const coupon = await createCoupon({ maxUses: 1 });
    await fillCart(a.user.id, product.id);
    await fillCart(b.user.id, product.id);

    const send = (c: typeof a) =>
      request(app).post('/api/orders').set(c.auth).send({ contactPhone: '9876543210', paymentMethod: 'online', couponCode: coupon.code });
    const results = await Promise.all([send(a), send(b)]);

    const ok = results.filter((r) => r.status < 300);
    const bad = results.filter((r) => r.status === 400);
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(1);
    // the losing order is rolled back entirely
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.couponRedemption.count()).toBe(1);
  });

  it('blocks reuse by the same customer (perUserLimit 1) but allows it again after cancelling', async () => {
    const c = await customer();
    const product = await createProduct(500);
    const coupon = await createCoupon({});

    const first = await place(c, product.id, coupon.code);
    expect(first.status).toBeLessThan(300);

    const second = await place(c, product.id, coupon.code);
    expect(second.status).toBe(400);
    expect(second.body.error.message).toMatch(/already used/i);

    const cancel = await request(app)
      .post(`/api/orders/${first.body.data.order.id}/cancel`)
      .set(c.auth)
      .send({ reason: 'Changed my mind' });
    expect(cancel.status).toBe(200);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(0);
    expect(await prisma.couponRedemption.count()).toBe(0);

    await prisma.cartItem.deleteMany({});
    const third = await place(c, product.id, coupon.code);
    expect(third.status).toBeLessThan(300);
  });

  it('honours a higher perUserLimit', async () => {
    const c = await customer();
    const product = await createProduct(500);
    const coupon = await createCoupon({ perUserLimit: 2 });

    expect((await place(c, product.id, coupon.code)).status).toBeLessThan(300);
    expect((await place(c, product.id, coupon.code)).status).toBeLessThan(300);
    expect((await place(c, product.id, coupon.code)).status).toBe(400);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(2);
  });

  it('rejects an expired or inactive coupon', async () => {
    const c = await customer();
    const product = await createProduct(500);
    const expired = await createCoupon({ expiresAt: new Date(Date.now() - 1000) });
    const inactive = await createCoupon({ isActive: false });

    expect((await place(c, product.id, expired.code)).status).toBe(400);
    await prisma.cartItem.deleteMany({});
    expect((await place(c, product.id, inactive.code)).status).toBe(400);
  });
});

describe('admin coupon list pagination and search', () => {
  it('pages the list, searches by code or description and keeps the envelope', async () => {
    const admin = await createUser('admin');
    await createCoupon({ code: 'DIWALI10', description: 'Festival offer' });
    await createCoupon({ code: 'WELCOME20', description: 'New customers' });
    await createCoupon({ code: 'DIWALI50' });

    const first = await request(app).get('/api/admin/coupons?limit=2').set(admin.auth);
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(2);
    expect(first.body.data.pagination).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });

    const second = await request(app).get('/api/admin/coupons?limit=2&page=2').set(admin.auth);
    expect(second.body.data.items).toHaveLength(1);

    const byCode = await request(app).get('/api/admin/coupons?search=diwali').set(admin.auth);
    expect(byCode.body.data.items.map((c: { code: string }) => c.code).sort()).toEqual(['DIWALI10', 'DIWALI50']);

    const byDescription = await request(app).get('/api/admin/coupons?search=new%20cust').set(admin.auth);
    expect(byDescription.body.data.items.map((c: { code: string }) => c.code)).toEqual(['WELCOME20']);

    expect((await request(app).get('/api/admin/coupons?limit=500').set(admin.auth)).status).toBe(400);
    const customerRes = await request(app).get('/api/admin/coupons').set((await createUser()).auth);
    expect(customerRes.status).toBe(403);
  });
});
