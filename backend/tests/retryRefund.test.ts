import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import crypto from 'crypto';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { verifyRazorpaySignature } from '../src/modules/payments/razorpay.service';
import { createBooking, createPaidOrder, createUser, resetDb } from './helpers/db';
import { sign } from './helpers/razorpay';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => prisma.$disconnect());

describe('verifyRazorpaySignature', () => {
  it('compares with crypto.timingSafeEqual', () => {
    const spy = vi.spyOn(crypto, 'timingSafeEqual');
    expect(verifyRazorpaySignature('order_1', 'pay_1', sign('order_1', 'pay_1'))).toBe(true);
    expect(spy).toHaveBeenCalled();
  });

  it('rejects wrong, short, long and non-hex signatures without throwing', () => {
    expect(verifyRazorpaySignature('order_1', 'pay_1', sign('order_1', 'pay_2'))).toBe(false);
    expect(verifyRazorpaySignature('order_1', 'pay_1', 'abc')).toBe(false);
    expect(verifyRazorpaySignature('order_1', 'pay_1', sign('order_1', 'pay_1') + '00')).toBe(false);
    expect(verifyRazorpaySignature('order_1', 'pay_1', '')).toBe(false);
    expect(verifyRazorpaySignature('order_1', 'pay_1', 'zz'.repeat(32))).toBe(false);
  });
});

const failedOrder = (userId: string) =>
  createPaidOrder(userId, { status: 'cancelled', refundError: 'gateway down' });
const failedBooking = (userId: string) =>
  createBooking(userId, { status: 'cancelled', paymentStatus: 'paid', paymentRef: 'pay_bk', refundError: 'gateway down' });

describe('retry refund (orders)', () => {
  it('re-runs a failed refund and clears refundError on success', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await failedOrder(user.id);
    refundMock.mockResolvedValue({ id: 'rfnd_retry' });

    const res = await request(app).post(`/api/admin/orders/${order.id}/retry-refund`).set(admin.auth);

    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe('refunded');
    expect(res.body.data.refundId).toBe('rfnd_retry');
    expect(res.body.data.refundError).toBeNull();
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the new error visible when the retry fails again', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await failedOrder(user.id);
    refundMock.mockRejectedValue(new Error('still down'));

    const res = await request(app).post(`/api/admin/orders/${order.id}/retry-refund`).set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.refundError).toBe('still down');
    expect(res.body.data.paymentStatus).toBe('paid');
  });

  it('rejects an order with no refund error, one not cancelled, or one already refunded', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const clean = await createPaidOrder(user.id, { status: 'cancelled' });
    const active = await createPaidOrder(user.id, { refundError: 'x' });
    const done = await createPaidOrder(user.id, { status: 'cancelled', paymentStatus: 'refunded', refundId: 'rfnd_x', refundError: 'x' });

    for (const o of [clean, active, done]) {
      const res = await request(app).post(`/api/admin/orders/${o.id}/retry-refund`).set(admin.auth);
      expect(res.status).toBe(400);
    }
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('is admin only and 404s for an unknown order', async () => {
    const admin = await createUser('admin');
    const { user, auth } = await createUser();
    const order = await failedOrder(user.id);
    expect((await request(app).post(`/api/admin/orders/${order.id}/retry-refund`).set(auth)).status).toBe(403);
    expect((await request(app).post(`/api/admin/orders/${crypto.randomUUID()}/retry-refund`).set(admin.auth)).status).toBe(404);
  });
});

describe('retry refund (bookings)', () => {
  it('re-runs a failed refund and clears refundError on success', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const booking = await failedBooking(user.id);
    refundMock.mockResolvedValue({ id: 'rfnd_bk_retry' });

    const res = await request(app).post(`/api/admin/bookings/${booking.id}/retry-refund`).set(admin.auth);

    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe('refunded');
    expect(res.body.data.refundId).toBe('rfnd_bk_retry');
    expect(res.body.data.refundError).toBeNull();
  });

  it('rejects a booking with no refund error or not cancelled; admin only', async () => {
    const admin = await createUser('admin');
    const { user, auth } = await createUser();
    const clean = await createBooking(user.id, { status: 'cancelled', paymentStatus: 'paid', paymentRef: 'pay_bk' });
    const active = await createBooking(user.id, { paymentStatus: 'paid', paymentRef: 'pay_bk', refundError: 'x' });
    expect((await request(app).post(`/api/admin/bookings/${clean.id}/retry-refund`).set(admin.auth)).status).toBe(400);
    expect((await request(app).post(`/api/admin/bookings/${active.id}/retry-refund`).set(admin.auth)).status).toBe(400);
    expect((await request(app).post(`/api/admin/bookings/${clean.id}/retry-refund`).set(auth)).status).toBe(403);
    expect(refundMock).not.toHaveBeenCalled();
  });
});
