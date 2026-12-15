import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const refundMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: refundMock, fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
const notifyPaymentSuccess = vi.fn();
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: (...args: unknown[]) => notifyPaymentSuccess(...args),
  notifyBookingUpdate: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { createBooking, createPaidOrder, createUser, resetDb } from './helpers/db';
import { webhookSignature } from './helpers/razorpay';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
  notifyPaymentSuccess.mockReset();
});
afterAll(() => prisma.$disconnect());

function post(event: unknown, signature?: string) {
  const body = JSON.stringify(event);
  return request(app)
    .post('/api/payments/razorpay/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', signature ?? webhookSignature(body))
    .send(body);
}

const captured = (over: Record<string, unknown> = {}) => ({
  event: 'payment.captured',
  payload: {
    payment: {
      entity: { id: 'pay_w1', order_id: 'order_rzp_1', amount: 118000, currency: 'INR', status: 'captured', ...over },
    },
  },
});

async function pendingOrder(userId: string, over: Record<string, unknown> = {}) {
  return createPaidOrder(userId, {
    status: 'pending',
    paymentStatus: 'pending',
    paymentRef: null,
    paidAt: null,
    ...over,
  });
}

describe('Razorpay webhook signature', () => {
  it('rejects a bad signature with 400 and changes nothing', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id);

    const res = await post(captured(), 'deadbeef');
    expect(res.status).toBe(400);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('pending');
  });

  it('rejects a missing signature', async () => {
    const res = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(captured()));
    expect(res.status).toBe(400);
  });
});

describe('payment.captured', () => {
  it('marks the order paid and confirmed with no client call, and notifies once', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id);

    const res = await post(captured());
    expect(res.status).toBe(200);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.paymentStatus).toBe('paid');
    expect(saved.status).toBe('confirmed');
    expect(saved.paymentRef).toBe('pay_w1');
    expect(notifyPaymentSuccess).toHaveBeenCalledTimes(1);
  });

  it('is idempotent: replaying the same event changes nothing', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id);

    await post(captured());
    const first = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    const replay = await post(captured());
    const second = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });

    expect(replay.status).toBe(200);
    expect(second.paidAt?.toISOString()).toBe(first.paidAt?.toISOString());
    expect(second.updatedAt.toISOString()).toBe(first.updatedAt.toISOString());
    expect(notifyPaymentSuccess).toHaveBeenCalledTimes(1);
  });

  it('survives two simultaneous deliveries (one transition, one notification)', async () => {
    const { user } = await createUser();
    await pendingOrder(user.id);
    const [a, b] = await Promise.all([post(captured()), post(captured())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(notifyPaymentSuccess).toHaveBeenCalledTimes(1);
  });

  it('does not flip a refunded order back to paid', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id, { paymentStatus: 'refunded', refundId: 'rfnd_x' });
    await post(captured());
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('refunded');
  });

  it('ignores a payment whose amount does not match', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id);
    const res = await post(captured({ amount: 100 }));
    expect(res.status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('pending');
  });

  it('ignores a non-INR payment', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id);
    await post(captured({ currency: 'USD' }));
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('pending');
  });

  it('matches by notes.orderId when the Razorpay order id is unknown', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id, { paymentTxnId: null });
    await post(captured({ order_id: 'order_other', notes: { orderId: order.id } }));
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('paid');
  });

  it('marks a booking paid and confirmed', async () => {
    const { user } = await createUser();
    const booking = await createBooking(user.id);
    await post(captured({ order_id: 'order_rzp_b1', amount: 100000 }));
    const saved = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(saved.paymentStatus).toBe('paid');
    expect(saved.status).toBe('confirmed');
  });

  it('refunds a late payment that lands on an already cancelled order', async () => {
    const { user } = await createUser();
    const order = await pendingOrder(user.id, { status: 'cancelled' });
    refundMock.mockResolvedValue({ id: 'rfnd_late' });

    await post(captured());

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(saved.status).toBe('cancelled');
    expect(saved.paymentStatus).toBe('refunded');
    expect(saved.refundId).toBe('rfnd_late');
  });
});

describe('payment.failed', () => {
  it('marks a pending order failed but never a paid one', async () => {
    const { user } = await createUser();
    const pending = await pendingOrder(user.id);
    const paid = await createPaidOrder(user.id, { paymentTxnId: 'order_paid_1' });

    await post({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f', order_id: 'order_rzp_1', amount: 118000, currency: 'INR' } } } });
    await post({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f2', order_id: 'order_paid_1', amount: 118000, currency: 'INR' } } } });

    expect((await prisma.order.findUniqueOrThrow({ where: { id: pending.id } })).paymentStatus).toBe('failed');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: paid.id } })).paymentStatus).toBe('paid');
  });
});

describe('refund events', () => {
  it('refund.processed records a dashboard-initiated refund, and replay is a no-op', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    const evt = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_d', payment_id: 'pay_1', amount: 118000 } } } };

    await post(evt);
    const first = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    await post(evt);
    const second = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });

    expect(first.paymentStatus).toBe('refunded');
    expect(first.refundId).toBe('rfnd_d');
    expect(Number(first.refundAmount)).toBe(1180);
    expect(second.updatedAt.toISOString()).toBe(first.updatedAt.toISOString());
  });

  it('refund.failed puts the order back to paid with a visible refundError', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { paymentStatus: 'refunded', refundId: 'rfnd_z', refundedAt: new Date() });

    await post({ event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_z', payment_id: 'pay_1', amount: 118000, error_description: 'Bank rejected' } } } });

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.paymentStatus).toBe('paid');
    expect(saved.refundId).toBeNull();
    expect(saved.refundError).toBe('Bank rejected');
  });

  it('acknowledges unknown events with 200', async () => {
    const res = await post({ event: 'something.else', payload: {} });
    expect(res.status).toBe(200);
  });
});
