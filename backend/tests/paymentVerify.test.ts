import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();
const captureMock = vi.fn();
const fetchPaymentsMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: fetchMock, capture: captureMock };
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
import { sign } from './helpers/razorpay';

beforeEach(async () => {
  await resetDb();
  fetchMock.mockReset();
  captureMock.mockReset();
  fetchPaymentsMock.mockReset();
});
afterAll(() => prisma.$disconnect());

const payment = (status: string, over: Record<string, unknown> = {}) => ({
  id: 'pay_v1',
  order_id: 'order_rzp_1',
  status,
  amount: 118000,
  currency: 'INR',
  ...over,
});

async function unpaidOrder(userId: string) {
  return createPaidOrder(userId, { status: 'pending', paymentStatus: 'pending', paymentRef: null, paidAt: null });
}
const verify = (auth: Record<string, string>, body: Record<string, unknown>) =>
  request(app).post('/api/payments/razorpay/verify').set(auth).send(body);

describe('POST /api/payments/razorpay/verify (orders)', () => {
  it('marks the order paid and confirmed for a valid signature and captured payment', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);
    fetchMock.mockResolvedValue(payment('captured'));

    const res = await verify(auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_v1'),
    });

    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe('paid');
    expect(res.body.data.status).toBe('confirmed');
  });

  it('rejects an invalid signature and does not mark the order paid', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);

    const res = await verify(auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_OTHER'),
    });

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).not.toBe('paid');
  });

  it('rejects an amount mismatch', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);
    fetchMock.mockResolvedValue(payment('captured', { amount: 100 }));

    const res = await verify(auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_v1'),
    });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/amount/i);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('failed');
  });

  it('captures an authorized payment first, then marks paid', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);
    fetchMock.mockResolvedValueOnce(payment('authorized')).mockResolvedValueOnce(payment('captured'));
    captureMock.mockResolvedValue({});

    const res = await verify(auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_v1'),
    });

    expect(res.status).toBe(200);
    expect(captureMock).toHaveBeenCalledWith('pay_v1', 118000, 'INR');
    expect(res.body.data.paymentStatus).toBe('paid');
  });

  it('never marks paid when an authorized payment cannot be captured', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);
    fetchMock.mockResolvedValue(payment('authorized'));
    captureMock.mockRejectedValue(new Error('capture failed'));

    const res = await verify(auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_v1'),
    });

    expect(res.status).toBe(400);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).not.toBe('paid');
  });

  it('rejects a payment that belongs to a different Razorpay order', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);
    fetchMock.mockResolvedValue(payment('captured', { order_id: 'order_someone_else' }));

    const res = await verify(auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_v1'),
    });
    expect(res.status).toBe(400);
  });

  it("cannot verify another customer's order", async () => {
    const owner = await createUser();
    const other = await createUser();
    const order = await unpaidOrder(owner.user.id);
    const res = await verify(other.auth, {
      orderId: order.id,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_v1',
      razorpaySignature: sign('order_rzp_1', 'pay_v1'),
    });
    expect(res.status).toBe(404);
  });
});

describe('sync endpoints', () => {
  it('order sync marks paid only when a captured payment for the exact amount exists', async () => {
    const { user, auth } = await createUser();
    const order = await unpaidOrder(user.id);

    fetchPaymentsMock.mockResolvedValue({ items: [payment('captured', { amount: 5 })] });
    let res = await request(app).post(`/api/payments/orders/${order.id}/sync`).set(auth);
    expect(res.body.data.paymentStatus).toBe('pending');

    fetchPaymentsMock.mockResolvedValue({ items: [payment('failed'), payment('captured')] });
    res = await request(app).post(`/api/payments/orders/${order.id}/sync`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe('paid');
  });

  it('booking sync marks paid for a captured payment', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id);
    fetchPaymentsMock.mockResolvedValue({ items: [payment('captured', { amount: 100000, order_id: 'order_rzp_b1' })] });

    const res = await request(app).post(`/api/payments/bookings/${booking.id}/sync`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe('paid');
  });

  it('a refunded order is never flipped back to paid by a later sync', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id, { paymentStatus: 'refunded', refundId: 'rfnd_1', status: 'cancelled' });
    fetchPaymentsMock.mockResolvedValue({ items: [payment('captured')] });

    await request(app).post(`/api/payments/orders/${order.id}/sync`).set(auth);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('refunded');
  });
});
