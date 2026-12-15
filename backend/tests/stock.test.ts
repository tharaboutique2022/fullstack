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
import { addAddress, createProduct, createUser, createVariantProduct, fillCart, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function customer() {
  const c = await createUser();
  await addAddress(c.user.id);
  return c;
}
const order = (c: Awaited<ReturnType<typeof customer>>) =>
  request(app).post('/api/orders').set(c.auth).send({ contactPhone: '9876543210', paymentMethod: 'online' });

describe('stock quantities (task 1.7)', () => {
  it('decrements stock when an order is placed and flips to out_of_stock at zero', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 2, stockStatus: 'in_stock' });
    await fillCart(c.user.id, product.id, 2);

    const res = await order(c);
    expect(res.status).toBe(201);
    const saved = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(saved.stockQuantity).toBe(0);
    expect(saved.stockStatus).toBe('out_of_stock');
  });

  it('two simultaneous orders for the last unit: exactly one succeeds', async () => {
    const a = await customer();
    const b = await customer();
    const product = await createProduct(500, { stockQuantity: 1, stockStatus: 'in_stock' });
    await fillCart(a.user.id, product.id, 1);
    await fillCart(b.user.id, product.id, 1);

    const results = await Promise.all([order(a), order(b)]);

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const failed = results.filter((r) => r.status === 400);
    expect(failed).toHaveLength(1);
    expect(failed[0].body.error.message).toMatch(/out of stock|only/i);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(0);
    expect(await prisma.order.count()).toBe(1);
  });

  it('variant stock race behaves the same', async () => {
    const a = await customer();
    const b = await customer();
    const { product, variant } = await createVariantProduct(500, 1);
    for (const c of [a, b]) {
      const cart = await prisma.cart.create({ data: { userId: c.user.id } });
      await prisma.cartItem.create({
        data: { cartId: cart.id, productId: product.id, variantId: variant.id, cartLineKey: `${product.id}:${variant.id}`, quantity: 1 },
      });
    }
    const results = await Promise.all([order(a), order(b)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stockQuantity).toBe(0);
  });

  it('says "Only N left" and changes nothing when the cart asks for more than is available', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 2, stockStatus: 'in_stock' });
    await fillCart(c.user.id, product.id, 3);

    const res = await order(c);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/Only 2 left/);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(2);
    expect(await prisma.cartItem.count()).toBe(1); // cart untouched
  });

  it('rolls back earlier lines when a later line is short', async () => {
    const c = await customer();
    const plenty = await createProduct(100, { stockQuantity: 10, stockStatus: 'in_stock' });
    const scarce = await createProduct(100, { stockQuantity: 1, stockStatus: 'in_stock' });
    await fillCart(c.user.id, plenty.id, 2);
    await fillCart(c.user.id, scarce.id, 5);

    expect((await order(c)).status).toBe(400);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: plenty.id } })).stockQuantity).toBe(10);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: scarce.id } })).stockQuantity).toBe(1);
    expect(await prisma.order.count()).toBe(0);
  });

  it('cancelling an order restores the unit and marks it in stock again', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 1, stockStatus: 'in_stock' });
    await fillCart(c.user.id, product.id, 1);
    const placed = await order(c);

    const cancel = await request(app)
      .post(`/api/orders/${placed.body.data.order.id}/cancel`)
      .set(c.auth)
      .send({ reason: 'Changed my mind' });
    expect(cancel.status).toBe(200);

    const saved = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(saved.stockQuantity).toBe(1);
    expect(saved.stockStatus).toBe('in_stock');

    // cancelling twice cannot restore twice
    const again = await request(app).post(`/api/orders/${placed.body.data.order.id}/cancel`).set(c.auth).send({ reason: 'Changed my mind' });
    expect(again.status).toBe(400);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(1);
  });

  it('cart rejects adding or updating above available stock', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 3, stockStatus: 'in_stock' });

    const tooMany = await request(app).post('/api/cart/items').set(c.auth).send({ productId: product.id, quantity: 4 });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.message).toMatch(/Only 3 left/);

    const ok = await request(app).post('/api/cart/items').set(c.auth).send({ productId: product.id, quantity: 2 });
    expect(ok.status).toBeLessThan(300);
    const itemId = ok.body.data.items[0].id;
    expect(ok.body.data.items[0].availableQuantity).toBe(3);

    const update = await request(app).patch(`/api/cart/items/${itemId}`).set(c.auth).send({ quantity: 4 });
    expect(update.status).toBe(400);
    const addMore = await request(app).post('/api/cart/items').set(c.auth).send({ productId: product.id, quantity: 2 });
    expect(addMore.status).toBe(400);
  });

  it('cart refuses an out-of-stock product', async () => {
    const c = await customer();
    const product = await createProduct(500, { stockQuantity: 0, stockStatus: 'out_of_stock' });
    const res = await request(app).post('/api/cart/items').set(c.auth).send({ productId: product.id, quantity: 1 });
    expect(res.status).toBe(400);
  });
});

describe('admin product stock fields', () => {
  it('derives stockStatus from stockQuantity on create and update', async () => {
    const admin = await createUser('admin');
    const base = await createProduct(100);
    const created = await request(app)
      .post('/api/admin/products')
      .set(admin.auth)
      .send({ categoryId: base.categoryId, name: 'Stocked Item', price: 250, stockQuantity: 4, lowStockThreshold: 2 });
    expect(created.status).toBe(201);
    expect(created.body.data.stockQuantity).toBe(4);
    expect(created.body.data.lowStockThreshold).toBe(2);
    expect(created.body.data.stockStatus).toBe('in_stock');

    const updated = await request(app)
      .put(`/api/admin/products/${created.body.data.id}`)
      .set(admin.auth)
      .send({ stockQuantity: 0 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.stockStatus).toBe('out_of_stock');
  });
});
