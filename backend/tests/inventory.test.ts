import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendEmail = vi.hoisted(() => vi.fn(async () => ({ sent: true })));
vi.mock('../src/services/email.service', () => ({ sendEmail }));
vi.mock('../src/services/notification.service', () => ({ notifyOrderUpdate: vi.fn(), notifyPaymentSuccess: vi.fn() }));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { sendLowStockEmail } from '../src/modules/inventory/inventory.service';
import { createPaidOrder, createProduct, createUser, createVariantProduct, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  sendEmail.mockClear();
});

describe('inventory', () => {
  it('adjusts stock with history, rejects going below zero and records cancel restocks', async () => {
    const staff = await createUser('staff');
    const product = await createProduct(500, { stockQuantity: 3 });
    const adjust = (change: number) =>
      request(app).post('/api/admin/inventory/adjust').set(staff.auth).send({ productId: product.id, change, reason: 'correction' });

    expect((await adjust(5)).body.data.quantity).toBe(8);
    expect((await adjust(-9)).status).toBe(400);
    expect((await adjust(-8)).body.data.quantity).toBe(0);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(after.stockStatus).toBe('out_of_stock');

    const customer = await createUser();
    const order = await createPaidOrder(customer.user.id, { paymentStatus: 'pending', paymentRef: null, paidAt: null });
    await prisma.orderItem.create({
      data: { orderId: order.id, productId: product.id, quantity: 2, priceAtOrder: 500, productName: product.name },
    });
    const cancelled = await request(app).patch(`/api/admin/orders/${order.id}/status`).set(staff.auth).send({ status: 'cancelled' });
    expect(cancelled.status).toBe(200);

    const history = await request(app).get(`/api/admin/inventory/${product.id}/history`).set(staff.auth);
    expect(history.body.data.items.map((r: { reason: string; change: number; quantityAfter: number }) => [r.reason, r.change, r.quantityAfter]))
      .toEqual([['cancel', 2, 2], ['correction', -8, 0], ['correction', 5, 8]]);
  });

  it('lists low and out-of-stock units, variants included, and is closed to customers', async () => {
    const manager = await createUser('manager');
    const low = await createProduct(500, { stockQuantity: 4 });
    const out = await createProduct(500, { stockQuantity: 0, stockStatus: 'out_of_stock' });
    await createProduct(500, { stockQuantity: 50 });
    const { variant } = await createVariantProduct(500, 2);
    const list = async (filter: string) =>
      (await request(app).get(`/api/admin/inventory?filter=${filter}`).set(manager.auth)).body.data.items;

    expect((await list('low')).map((r: { variantId: string | null; productId: string }) => r.variantId ?? r.productId).sort())
      .toEqual([low.id, variant.id].sort());
    expect((await list('out')).map((r: { productId: string }) => r.productId)).toEqual([out.id]);
    expect((await list('all'))).toHaveLength(4);
    const customer = await createUser();
    expect((await request(app).get('/api/admin/inventory').set(customer.auth)).status).toBe(403);
  });

  it('emails the owner once a day, from 08:00 India time', async () => {
    await createProduct(500, { stockQuantity: 1 });
    expect((await sendLowStockEmail(new Date('2026-03-10T02:00:00Z'))).sent).toBe(false); // 07:30 IST
    const morning = new Date('2026-03-10T03:00:00Z');
    const results = await Promise.all([sendLowStockEmail(morning), sendLowStockEmail(morning)]);
    expect(results.filter((r) => r.sent)).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]).toMatchObject([{ to: 'owner@test.local' }]);
    expect((await sendLowStockEmail(new Date('2026-03-11T03:00:00Z'))).sent).toBe(true);
  });
});
