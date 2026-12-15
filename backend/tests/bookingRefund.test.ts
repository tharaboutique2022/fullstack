import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const refundMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: refundMock, fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
const notifyBookingUpdate = vi.fn();
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: (...args: unknown[]) => notifyBookingUpdate(...args),
}));

import request from 'supertest';
import { addDaysToDateOnly, dateOnlyToUtcDate, todayDateOnly } from '@ecomm/shared';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import {
  appointmentStartsAt,
  BOOKING_FULL_REFUND_HOURS,
  hoursUntilAppointment,
  parseSlotMinutes,
} from '../src/modules/bookings/booking.time';
import { createBooking, createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
  notifyBookingUpdate.mockReset();
});
afterAll(() => prisma.$disconnect());

const paid = { paymentStatus: 'paid', paymentRef: 'pay_bk1', status: 'confirmed', paidAt: new Date() };
/** An appointment safely more than 24h away (day after tomorrow, 12:00 AM IST). */
const farAway = { bookingDate: dateOnlyToUtcDate(addDaysToDateOnly(todayDateOnly(), 2)), bookingTime: '12:00 AM' };
/** An appointment less than 24h away (today 11:59 PM IST; even if already past it is < 24h). */
const soon = { bookingDate: dateOnlyToUtcDate(todayDateOnly()), bookingTime: '11:59 PM' };

const cancelAsUser = (auth: Record<string, string>, id: string) =>
  request(app).post(`/api/bookings/${id}/cancel`).set(auth).send({ reason: 'Plans changed' });
const cancelAsAdmin = (auth: Record<string, string>, id: string) =>
  request(app).patch(`/api/admin/bookings/${id}/status`).set(auth).send({ status: 'cancelled' });

describe('booking time helpers', () => {
  it('parses 12-hour and 24-hour slots', () => {
    expect(parseSlotMinutes('12:00 AM')).toBe(0);
    expect(parseSlotMinutes('10:30 AM')).toBe(630);
    expect(parseSlotMinutes('12:00 PM')).toBe(720);
    expect(parseSlotMinutes('01:00 PM')).toBe(780);
    expect(parseSlotMinutes('13:15')).toBe(795);
    expect(parseSlotMinutes('nonsense')).toBeNull();
  });

  it('converts date + IST slot to the right instant and hours', () => {
    const date = new Date(Date.UTC(2030, 0, 15));
    expect(appointmentStartsAt(date, '10:00 AM').toISOString()).toBe('2030-01-15T04:30:00.000Z');
    const now = new Date('2030-01-14T04:30:00.000Z');
    expect(hoursUntilAppointment(date, '10:00 AM', now)).toBeCloseTo(24, 5);
    expect(hoursUntilAppointment(date, '10:00 AM', new Date(now.getTime() + 60_000))).toBeLessThan(
      BOOKING_FULL_REFUND_HOURS
    );
  });
});

describe('user cancel of a booking (task 1.4)', () => {
  it('refunds a paid booking in full when 24h+ away and notifies the user', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { ...paid, ...farAway });
    refundMock.mockResolvedValue({ id: 'rfnd_bk1' });

    const res = await cancelAsUser(auth, booking.id);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.paymentStatus).toBe('refunded');
    expect(res.body.data.refundId).toBe('rfnd_bk1');
    expect(refundMock).toHaveBeenCalledWith('pay_bk1', expect.objectContaining({ amount: 100000 }));
    expect(notifyBookingUpdate).toHaveBeenCalledTimes(1);
    expect(String(notifyBookingUpdate.mock.calls[0][4])).toMatch(/refund/i);
  });

  it('blocks a user cancel inside 24h and does not refund', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { ...paid, ...soon });

    const res = await cancelAsUser(auth, booking.id);

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/24 hours/);
    expect(res.body.error.message).toMatch(/support/i);
    expect(refundMock).not.toHaveBeenCalled();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('confirmed');
  });

  it('cancels an unpaid booking without calling Razorpay', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { ...farAway });

    const res = await cancelAsUser(auth, booking.id);
    expect(res.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('cancels but exposes refundError when the refund fails', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { ...paid, ...farAway });
    refundMock.mockRejectedValue(new Error('gateway down'));

    const res = await cancelAsUser(auth, booking.id);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.paymentStatus).toBe('paid');
    expect(res.body.data.refundError).toBe('gateway down');
  });

  it('cannot be cancelled twice (one refund only)', async () => {
    const { user, auth } = await createUser();
    const booking = await createBooking(user.id, { ...paid, ...farAway });
    refundMock.mockResolvedValue({ id: 'rfnd_bk2' });

    await cancelAsUser(auth, booking.id);
    const again = await cancelAsUser(auth, booking.id);
    expect(again.status).toBe(400);
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it("cannot cancel someone else's booking", async () => {
    const owner = await createUser();
    const other = await createUser();
    const booking = await createBooking(owner.user.id, { ...paid, ...farAway });
    expect((await cancelAsUser(other.auth, booking.id)).status).toBe(404);
  });
});

describe('admin cancel of a booking (task 1.4)', () => {
  it('always refunds in full, even inside 24h', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const booking = await createBooking(user.id, { ...paid, ...soon });
    refundMock.mockResolvedValue({ id: 'rfnd_bk3' });

    const res = await cancelAsAdmin(admin.auth, booking.id);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.paymentStatus).toBe('refunded');
    expect(res.body.data.refundId).toBe('rfnd_bk3');
    expect(notifyBookingUpdate).toHaveBeenCalledTimes(1);
  });

  it('shows refundError to the admin when the refund fails', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const booking = await createBooking(user.id, { ...paid, ...farAway });
    refundMock.mockRejectedValue(new Error('insufficient balance'));

    const res = await cancelAsAdmin(admin.auth, booking.id);
    expect(res.status).toBe(200);
    expect(res.body.data.refundError).toBe('insufficient balance');
    expect(res.body.data.paymentStatus).toBe('paid');
  });

  it('rejects cancelling a completed booking', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const booking = await createBooking(user.id, { ...paid, status: 'completed' });
    expect((await cancelAsAdmin(admin.auth, booking.id)).status).toBe(400);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('other status changes still work', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const booking = await createBooking(user.id, { ...paid });
    const res = await request(app).patch(`/api/admin/bookings/${booking.id}/status`).set(admin.auth).send({ status: 'completed' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('completed');
  });
});
