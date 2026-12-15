import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const refundMock = vi.fn();
const fetchMock = vi.fn();
const fetchPaymentsMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: refundMock, fetch: fetchMock, capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: fetchPaymentsMock };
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
import { createBooking, createPaidOrder, createUser, resetDb } from './helpers/db';
import { sign, webhookSignature } from './helpers/razorpay';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
  fetchMock.mockReset();
  fetchPaymentsMock.mockReset();
  refundMock.mockResolvedValue({ id: 'rfnd_dup' });
});
afterAll(() => prisma.$disconnect());

function webhook(paymentOver: Record<string, unknown> = {}) {
  const body = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: { id: 'pay_dup', order_id: 'order_rzp_1', amount: 118000, currency: 'INR', status: 'captured', ...paymentOver },
      },
    },
  });
  return request(app)
    .post('/api/payments/razorpay/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', webhookSignature(body))
    .send(body);
}

describe('second payment for an already paid order (webhook)', () => {
  it('refunds the extra payment, records it, and leaves the original payment untouched', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id); // paid with pay_1
    const before = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });

    const res = await webhook();

    expect(res.status).toBe(200);
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith('pay_dup', expect.objectContaining({ amount: 118000 }));

    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.paymentRef).toBe('pay_1');
    expect(after.paymentStatus).toBe('paid');
    expect(after.refundId).toBeNull();
    expect(after.updatedAt.toISOString()).toBe(before.updatedAt.toISOString());

    const records = await prisma.extraPaymentRefund.findMany();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ paymentId: 'pay_dup', orderId: order.id, refundId: 'rfnd_dup' });
    expect(Number(records[0].amount)).toBe(1180);
    expect(records[0].refundedAt).toBeInstanceOf(Date);
  });

  it('replaying the same event does not refund twice', async () => {
    const { user } = await createUser();
    await createPaidOrder(user.id);
    await webhook();
    await webhook();
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(await prisma.extraPaymentRefund.count()).toBe(1);
  });

  it('does nothing when the event is for the payment that already paid the order', async () => {
    const { user } = await createUser();
    await createPaidOrder(user.id);
    await webhook({ id: 'pay_1' });
    expect(refundMock).not.toHaveBeenCalled();
    expect(await prisma.extraPaymentRefund.count()).toBe(0);
  });

  it('does not refund when the amount does not match the order', async () => {
    const { user } = await createUser();
    await createPaidOrder(user.id);
    await webhook({ amount: 5000 });
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('records the error when the extra refund fails, and retries on the next delivery', async () => {
    const { user } = await createUser();
    await createPaidOrder(user.id);
    refundMock.mockRejectedValueOnce(new Error('gateway down'));

    await webhook();
    let record = await prisma.extraPaymentRefund.findFirstOrThrow();
    expect(record.refundId).toBeNull();
    expect(record.error).toBe('gateway down');

    await webhook(); // Razorpay redelivers; now it works
    record = await prisma.extraPaymentRefund.findFirstOrThrow();
    expect(record.refundId).toBe('rfnd_dup');
    expect(record.error).toBeNull();
    expect(refundMock).toHaveBeenCalledTimes(2);
  });

  it('refunds an extra payment for an order whose own payment was already refunded', async () => {
    const { user } = await createUser();
    await createPaidOrder(user.id, { paymentStatus: 'refunded', refundId: 'rfnd_orig', status: 'cancelled' });
    await webhook();
    expect(refundMock).toHaveBeenCalledWith('pay_dup', expect.anything());
    expect((await prisma.order.findFirstOrThrow()).refundId).toBe('rfnd_orig');
  });

  it('works for bookings too', async () => {
    const { user } = await createUser();
    const booking = await createBooking(user.id, { paymentStatus: 'paid', paymentRef: 'pay_b_orig', status: 'confirmed' });
    await webhook({ order_id: 'order_rzp_b1', amount: 100000 });
    expect(refundMock).toHaveBeenCalledWith('pay_dup', expect.objectContaining({ amount: 100000 }));
    const record = await prisma.extraPaymentRefund.findFirstOrThrow();
    expect(record.bookingId).toBe(booking.id);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).paymentRef).toBe('pay_b_orig');
  });
});

describe('second payment for an already paid order (verify and sync)', () => {
  it('verify: a second valid captured payment is refunded, the order keeps the original payment', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    fetchMock.mockResolvedValue({ id: 'pay_dup', order_id: 'order_rzp_1', status: 'captured', amount: 118000, currency: 'INR' });

    const res = await request(app).post('/api/payments/razorpay/verify').set(auth).send({
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_dup',
      razorpaySignature: sign('order_rzp_1', 'pay_dup'),
    });

    expect(res.status).toBe(200);
    expect(res.body.data.paymentRef).toBe('pay_1');
    expect(refundMock).toHaveBeenCalledWith('pay_dup', expect.anything());
    expect(await prisma.extraPaymentRefund.count()).toBe(1);
  });

  it('verify: re-verifying the original payment refunds nothing', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    const res = await request(app).post('/api/payments/razorpay/verify').set(auth).send({
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_1',
      razorpaySignature: sign('order_rzp_1', 'pay_1'),
    });
    expect(res.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('verify: a forged signature never triggers a refund', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    const res = await request(app).post('/api/payments/razorpay/verify').set(auth).send({
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_dup',
      razorpaySignature: 'forged',
    });
    expect(res.status).toBe(400);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('sync: refunds each extra captured payment once, never the original', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    fetchPaymentsMock.mockResolvedValue({
      items: [
        { id: 'pay_1', status: 'captured', amount: 118000, currency: 'INR' },
        { id: 'pay_dup', status: 'captured', amount: 118000, currency: 'INR' },
        { id: 'pay_failed', status: 'failed', amount: 118000, currency: 'INR' },
        { id: 'pay_other_amt', status: 'captured', amount: 100, currency: 'INR' },
      ],
    });

    await request(app).post(`/api/payments/orders/${order.id}/sync`).set(auth);
    await request(app).post(`/api/payments/orders/${order.id}/sync`).set(auth);

    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith('pay_dup', expect.anything());
  });

  it('booking sync refunds an extra captured payment', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { paymentStatus: 'paid', paymentRef: 'pay_b_orig', status: 'confirmed' });
    fetchPaymentsMock.mockResolvedValue({
      items: [
        { id: 'pay_b_orig', status: 'captured', amount: 100000, currency: 'INR' },
        { id: 'pay_b_dup', status: 'captured', amount: 100000, currency: 'INR' },
      ],
    });
    await request(app).post(`/api/payments/bookings/${booking.id}/sync`).set(auth);
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith('pay_b_dup', expect.anything());
  });
});
