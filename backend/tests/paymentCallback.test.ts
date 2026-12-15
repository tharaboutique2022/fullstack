import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: fetchMock, capture: vi.fn() };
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
import { createBooking, createUser, resetDb } from './helpers/db';
import { sign } from './helpers/razorpay';

beforeEach(async () => {
  await resetDb();
  fetchMock.mockReset();
});
afterAll(() => prisma.$disconnect());

const payment = (status: string, amount = 100000) => ({
  id: 'pay_9',
  order_id: 'order_rzp_b1',
  status,
  amount,
  currency: 'INR',
});

describe('GET /api/payments/razorpay/callback for bookings (task 1.6)', () => {
  it('marks a booking paid through the redirect flow', async () => {
    const { user } = await createUser();
    const booking = await createBooking(user.id);
    fetchMock.mockResolvedValue(payment('captured'));

    const res = await request(app).get('/api/payments/razorpay/callback').query({
      bookingId: booking.id,
      razorpay_order_id: 'order_rzp_b1',
      razorpay_payment_id: 'pay_9',
      razorpay_signature: sign('order_rzp_b1', 'pay_9'),
    });

    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('status=success');
    expect(res.headers.location).toContain(`bookingId=${booking.id}`);
    const saved = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(saved.paymentStatus).toBe('paid');
    expect(saved.status).toBe('confirmed');
    expect(saved.paymentRef).toBe('pay_9');
  });

  it('redirects to failure and leaves the booking unpaid on a bad signature', async () => {
    const { user } = await createUser();
    const booking = await createBooking(user.id);

    const res = await request(app).get('/api/payments/razorpay/callback').query({
      bookingId: booking.id,
      razorpay_order_id: 'order_rzp_b1',
      razorpay_payment_id: 'pay_9',
      razorpay_signature: 'bad',
    });

    expect(res.headers.location).toContain('status=failure');
    const saved = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(saved.paymentStatus).toBe('pending');
  });

  it('does not mark a booking paid for an authorized-only payment that cannot be captured', async () => {
    const { user } = await createUser();
    const booking = await createBooking(user.id);
    fetchMock.mockResolvedValue(payment('authorized'));

    const res = await request(app).get('/api/payments/razorpay/callback').query({
      bookingId: booking.id,
      razorpay_order_id: 'order_rzp_b1',
      razorpay_payment_id: 'pay_9',
      razorpay_signature: sign('order_rzp_b1', 'pay_9'),
    });

    expect(res.headers.location).toContain('status=failure');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).paymentStatus).toBe('pending');
  });
});
