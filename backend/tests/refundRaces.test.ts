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

import request from 'supertest';
import { addDaysToDateOnly, dateOnlyToUtcDate, todayDateOnly } from '@ecomm/shared';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { createBooking, createPaidOrder, createUser, resetDb } from './helpers/db';
import { afterNextRead } from './helpers/race';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
  refundMock.mockResolvedValue({ id: 'rfnd_race' });
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => prisma.$disconnect());

const farAway = { bookingDate: dateOnlyToUtcDate(addDaysToDateOnly(todayDateOnly(), 2)), bookingTime: '12:00 AM' };
const lands = (model: 'order' | 'booking', id: string) => async () => {
  // the payment webhook lands right after the pre-read, before the cancel step
  const data = { paymentStatus: 'paid' as const, paymentRef: 'pay_race', status: 'confirmed' as const, paidAt: new Date() };
  if (model === 'order') await prisma.order.update({ where: { id }, data });
  else await prisma.booking.update({ where: { id }, data });
};

describe('refund is decided from a fresh read after the cancel step', () => {
  it('user cancels an order that was paid after the pre-read: it is refunded', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null, paidAt: null });
    afterNextRead(prisma.order, 'findFirst', lands('order', order.id));

    const res = await request(app).post(`/api/orders/${order.id}/cancel`).set(auth).send({ reason: 'Changed my mind' });

    expect(res.status).toBe(200);
    expect(refundMock).toHaveBeenCalledWith('pay_race', expect.anything());
    expect(res.body.data.paymentStatus).toBe('refunded');
  });

  it('admin cancels an order that was paid after the pre-read: it is refunded', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null, paidAt: null });
    afterNextRead(prisma.order, 'findUnique', lands('order', order.id));

    const res = await request(app).patch(`/api/admin/orders/${order.id}/status`).set(admin.auth).send({ status: 'cancelled' });

    expect(res.status).toBe(200);
    expect(refundMock).toHaveBeenCalledWith('pay_race', expect.anything());
    expect(res.body.data.paymentStatus).toBe('refunded');
  });

  it('user cancels a booking that was paid after the pre-read: it is refunded', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { ...farAway });
    afterNextRead(prisma.booking, 'findFirst', lands('booking', booking.id));

    const res = await request(app).post(`/api/bookings/${booking.id}/cancel`).set(auth).send({ reason: 'Plans changed' });

    expect(res.status).toBe(200);
    expect(refundMock).toHaveBeenCalledWith('pay_race', expect.anything());
    expect(res.body.data.paymentStatus).toBe('refunded');
  });

  it('admin cancels a booking that was paid after the pre-read: it is refunded', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const booking = await createBooking(user.id, { ...farAway });
    afterNextRead(prisma.booking, 'findUnique', lands('booking', booking.id));

    const res = await request(app).patch(`/api/admin/bookings/${booking.id}/status`).set(admin.auth).send({ status: 'cancelled' });

    expect(res.status).toBe(200);
    expect(refundMock).toHaveBeenCalledWith('pay_race', expect.anything());
    expect(res.body.data.paymentStatus).toBe('refunded');
  });

  it('an order that really is unpaid is still not refunded', async () => {
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null, paidAt: null });
    const res = await request(app).post(`/api/orders/${order.id}/cancel`).set(auth).send({ reason: 'Changed my mind' });
    expect(res.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
  });
});
