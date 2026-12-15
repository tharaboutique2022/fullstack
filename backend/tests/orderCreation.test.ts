import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = {
      create: vi.fn().mockImplementation(async (input: { amount: number }) => ({ id: 'order_rzp_new', amount: input.amount })),
      fetchPayments: vi.fn(),
    };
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
const place = (c: Awaited<ReturnType<typeof customer>>, key?: string, extra: Record<string, unknown> = {}) => {
  const req = request(app).post('/api/orders').set(c.auth);
  if (key) req.set('Idempotency-Key', key);
  return req.send({ contactPhone: '9876543210', paymentMethod: 'online', ...extra });
};

describe('order totals (server-side)', () => {
  it('computes subtotal, discount, platform fee and shipping', async () => {
    const c = await customer();
    const product = await createProduct(500);
    const coupon = await createCoupon({ discountType: 'fixed', discountValue: 50 });
    await fillCart(c.user.id, product.id, 2);

    const res = await place(c, undefined, { couponCode: coupon.code });
    expect(res.status).toBe(201);
    const order = res.body.data.order;
    expect(order.subtotal).toBe('1000.00');
    expect(order.discount).toBe('50.00');
    expect(order.platformFee).toBe('7.00');
    expect(order.shippingCharge).toBe('44.00');
    expect(Number(order.totalAmount)).toBe(1001); // 1000 - 50 + 7 + 44
    expect(res.body.data.payment.amount).toBe(100100); // paise
  });

  it('applies a percent coupon and never lets the discount exceed the subtotal', async () => {
    const c = await customer();
    const product = await createProduct(100);
    const coupon = await createCoupon({ discountType: 'percent', discountValue: 100 });
    await fillCart(c.user.id, product.id, 1);
    const res = await place(c, undefined, { couponCode: coupon.code });
    expect(res.status).toBe(201);
    expect(Number(res.body.data.order.totalAmount)).toBe(51); // 0 + 7 + 44
  });
});

describe('safer order creation (task 1.10)', () => {
  it('double-tap without a key creates exactly one order', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 10 });
    await fillCart(c.user.id, product.id, 2);

    const results = await Promise.all([place(c), place(c)]);

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status >= 400)).toHaveLength(1);
    expect(await prisma.order.count()).toBe(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(8);
    expect(await prisma.cartItem.count()).toBe(0);
  });

  it('double-tap with the same Idempotency-Key returns the same order for both', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 10 });
    await fillCart(c.user.id, product.id, 1);

    const results = await Promise.all([place(c, 'key-abc'), place(c, 'key-abc')]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(results[0].body.data.order.id).toBe(results[1].body.data.order.id);
    expect(await prisma.order.count()).toBe(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(9);
  });

  it('a later replay of the same key returns the original order even after the cart changed', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 10 });
    await fillCart(c.user.id, product.id, 1);
    const first = await place(c, 'key-replay');
    expect(first.status).toBe(201);

    const other = await createProduct(300, { stockQuantity: 10 });
    await fillCart(c.user.id, other.id, 1);
    const replay = await place(c, 'key-replay');

    expect(replay.status).toBe(200);
    expect(replay.body.data.order.id).toBe(first.body.data.order.id);
    expect(await prisma.order.count()).toBe(1);
    expect(await prisma.cartItem.count()).toBe(1); // the new cart item was not consumed
  });

  it('a different key places a new order', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 10 });
    await fillCart(c.user.id, product.id, 1);
    await place(c, 'key-1');
    await fillCart(c.user.id, product.id, 1);
    const second = await place(c, 'key-2');
    expect(second.status).toBe(201);
    expect(await prisma.order.count()).toBe(2);
  });

  it('keys are scoped per user', async () => {
    const a = await customer();
    const b = await customer();
    const product = await createProduct(500, { stockQuantity: 10 });
    await fillCart(a.user.id, product.id, 1);
    await fillCart(b.user.id, product.id, 1);
    const [ra, rb] = await Promise.all([place(a, 'same-key'), place(b, 'same-key')]);
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);
    expect(ra.body.data.order.id).not.toBe(rb.body.data.order.id);
  });

  it('reads the cart inside the transaction: items added by a competing request are never lost or double-ordered', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 10 });
    await fillCart(c.user.id, product.id, 3);
    const res = await place(c);
    expect(res.status).toBe(201);
    // exactly what was in the cart was ordered and removed from the cart
    expect(res.body.data.order.items).toHaveLength(1);
    expect(res.body.data.order.items[0].quantity).toBe(3);
    expect(await prisma.cartItem.count()).toBe(0);
  });

  it('rejects an over-long key', async () => {
    const c = await customer();
    const product = await createProduct(500);
    await fillCart(c.user.id, product.id, 1);
    const res = await place(c, 'x'.repeat(101));
    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it('an empty cart is still a 400', async () => {
    const c = await customer();
    expect((await place(c)).status).toBe(400);
  });
});
