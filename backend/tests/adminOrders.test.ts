import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const refundMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: refundMock, fetch: vi.fn(), capture: vi.fn() };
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
import { createCoupon, createPaidOrder, createProduct, createUser, fillCart, addAddress, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
});
afterAll(() => prisma.$disconnect());

const setStatus = (admin: { auth: Record<string, string> }, id: string, status: string) =>
  request(app)
    .patch(`/api/admin/orders/${id}/status`)
    .set(admin.auth)
    // Shipping needs a courier and a tracking number (task 3.3); other statuses are only accepted with shipped.
    .send(status === 'shipped' ? { status, courierName: 'Delhivery', trackingId: 'TRK-HAPPY' } : { status });

describe('admin order status transitions (task 1.3)', () => {
  const rejected: Array<[string, string]> = [
    ['pending', 'shipped'],
    ['pending', 'delivered'],
    ['pending', 'processing'],
    ['confirmed', 'delivered'],
    ['confirmed', 'pending'],
    ['processing', 'confirmed'],
    ['shipped', 'cancelled'],
    ['shipped', 'processing'],
    ['delivered', 'cancelled'],
    ['delivered', 'shipped'],
    ['cancelled', 'confirmed'],
    ['cancelled', 'pending'],
  ];

  it.each(rejected)('rejects %s -> %s', async (from, to) => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: from, paymentStatus: 'pending' });

    const res = await setStatus(admin, order.id, to);
    expect(res.status).toBe(400);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(from);
  });

  it('allows the full happy path pending -> confirmed -> processing -> shipped -> delivered', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending' });

    for (const next of ['confirmed', 'processing', 'shipped', 'delivered']) {
      const res = await setStatus(admin, order.id, next);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(next);
    }
    // delivered is final
    expect((await setStatus(admin, order.id, 'delivered')).status).toBe(400);
  });

  it('allows confirmed -> shipped directly and keeps the tracking id', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'confirmed' });
    const res = await request(app)
      .patch(`/api/admin/orders/${order.id}/status`)
      .set(admin.auth)
      .send({ status: 'shipped', courierName: 'DTDC', trackingId: 'TRK123' });
    expect(res.status).toBe(200);
    expect(res.body.data.trackingId).toBe('TRK123');
  });
});

describe('admin cancel (task 1.3)', () => {
  it('refunds a paid order in full, restores stock and the coupon use', async () => {
    const admin = await createUser('admin');
    const customer = await createUser();
    await addAddress(customer.user.id);
    const product = await createProduct(500, { stockQuantity: 3 });
    const coupon = await createCoupon({ maxUses: 5 });
    await fillCart(customer.user.id, product.id, 2);
    const placed = await request(app)
      .post('/api/orders')
      .set(customer.auth)
      .send({ contactPhone: '9876543210', paymentMethod: 'online', couponCode: coupon.code });
    expect(placed.status).toBe(201);
    const orderId = placed.body.data.order.id as string;
    await prisma.order.update({
      where: { id: orderId },
      data: { paymentStatus: 'paid', paymentRef: 'pay_adm', status: 'confirmed' },
    });
    refundMock.mockResolvedValue({ id: 'rfnd_adm' });

    const res = await setStatus(admin, orderId, 'cancelled');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.paymentStatus).toBe('refunded');
    expect(res.body.data.refundId).toBe('rfnd_adm');
    const total = Number(res.body.data.totalAmount);
    expect(refundMock).toHaveBeenCalledWith('pay_adm', expect.objectContaining({ amount: Math.round(total * 100) }));
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(3);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(0);
  });

  it('cancels but exposes refundError when the refund fails', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockRejectedValue(new Error('gateway down'));

    const res = await setStatus(admin, order.id, 'cancelled');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.paymentStatus).toBe('paid');
    expect(res.body.data.refundError).toBe('gateway down');
  });

  it('does not call Razorpay for an unpaid order', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null });

    const res = await setStatus(admin, order.id, 'cancelled');
    expect(res.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('does not refund twice when cancelled twice', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockResolvedValue({ id: 'rfnd_once' });

    await setStatus(admin, order.id, 'cancelled');
    const second = await setStatus(admin, order.id, 'cancelled');
    expect(second.status).toBe(400);
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it('requires an admin', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    const res = await request(app).patch(`/api/admin/orders/${order.id}/status`).set(auth).send({ status: 'cancelled' });
    expect(res.status).toBe(403);
  });
});
