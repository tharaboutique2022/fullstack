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
import { refundPayment } from '../src/modules/payments/razorpay.service';
import { createPaidOrder, createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
});
afterAll(() => prisma.$disconnect());

const asEntity = (o: { id: string; orderNumber: string; paymentRef: string | null; refundId: string | null }) => ({
  id: o.id,
  kind: 'order' as const,
  number: o.orderNumber,
  paymentRef: o.paymentRef,
  refundId: o.refundId,
});

describe('refundPayment', () => {
  it('stores refund details and marks the order refunded on success', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockResolvedValue({ id: 'rfnd_1' });

    expect(await refundPayment(asEntity(order), 1180)).toBe(true);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.paymentStatus).toBe('refunded');
    expect(saved.refundId).toBe('rfnd_1');
    expect(saved.refundedAt).toBeInstanceOf(Date);
    expect(Number(saved.refundAmount)).toBe(1180);
    expect(saved.refundError).toBeNull();
    // paise conversion + receipt/notes passed for idempotency on Razorpay's side
    expect(refundMock).toHaveBeenCalledWith(
      'pay_1',
      expect.objectContaining({ amount: 118000, receipt: expect.stringContaining('refund-'), notes: expect.any(Object) })
    );
  });

  it('records refundError (and keeps payment paid) when Razorpay fails', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockRejectedValue({ error: { description: 'Insufficient balance' } });

    expect(await refundPayment(asEntity(order), 1180)).toBe(false);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.refundError).toBe('Insufficient balance');
    expect(saved.refundId).toBeNull();
    expect(saved.paymentStatus).toBe('paid');
  });

  it('is idempotent: does not call Razorpay again once refundId is set', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { refundId: 'rfnd_old' });

    expect(await refundPayment(asEntity(order), 1180)).toBe(true);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('records an error when there is no payment reference', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { paymentRef: null });

    expect(await refundPayment(asEntity(order), 1180)).toBe(false);
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.refundError).toMatch(/payment reference/i);
  });
});

describe('user cancel of a paid order', () => {
  it('refunds and exposes refund fields in the response', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockResolvedValue({ id: 'rfnd_2' });

    const res = await request(app).post(`/api/orders/${order.id}/cancel`).set(auth).send({ reason: 'Changed my mind' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.paymentStatus).toBe('refunded');
    expect(res.body.data.refundId).toBe('rfnd_2');
  });

  it('shows refundError to the client when the refund fails', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockRejectedValue(new Error('gateway down'));

    const res = await request(app).post(`/api/orders/${order.id}/cancel`).set(auth).send({ reason: 'Changed my mind' });
    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe('paid');
    expect(res.body.data.refundError).toBe('gateway down');
  });
});
