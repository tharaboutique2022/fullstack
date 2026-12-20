import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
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
import { expireUnpaidBookings } from '../src/services/orderExpiry.service';
import { createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  notifyBookingUpdate.mockReset();
});
afterAll(() => prisma.$disconnect());

const day = (n: number) => addDaysToDateOnly(todayDateOnly(), n);
const weekdayOf = (d: string) => dateOnlyToUtcDate(d).getUTCDay();
let seq = 0;

async function setup(providerData: Record<string, unknown> = {}) {
  seq += 1;
  const category = await prisma.serviceCategory.create({ data: { name: `Cat ${seq}`, slug: `av-cat-${seq}-${Date.now()}` } });
  const provider = await prisma.serviceProvider.create({
    data: {
      categoryId: category.id,
      name: `P ${seq}`,
      slug: `av-prov-${seq}-${Date.now()}`,
      priceFrom: 1000,
      timeSlots: { create: [{ slotTime: '10:00 AM', sortOrder: 0 }, { slotTime: '11:00 AM', sortOrder: 1 }] },
      packages: { create: [{ name: 'Pkg', priceMin: 1000 }] },
      ...providerData,
    },
    include: { packages: true },
  });
  return { provider, pkg: provider.packages[0] };
}

async function customer() {
  const { auth } = await createUser();
  return auth;
}

const book = (auth: Record<string, string>, providerId: string, packageId: string, bookingDate: string, bookingTime = '10:00 AM') =>
  request(app).post('/api/bookings').set(auth).send({ providerId, packageId, bookingDate, bookingTime, contactPhone: '9876543210' });

describe('booking availability engine (task 3.6)', () => {
  it('lets exactly one of several parallel requests take the last slot', async () => {
    const { provider, pkg } = await setup();
    const auths = await Promise.all([customer(), customer(), customer(), customer(), customer()]);
    const results = await Promise.all(auths.map((a) => book(a, provider.id, pkg.id, day(3))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await prisma.booking.count({ where: { providerId: provider.id } })).toBe(1);
  });

  it('capacity 2 allows two bookings and refuses the third', async () => {
    const { provider, pkg } = await setup({ slotCapacity: 2 });
    const auths = await Promise.all([customer(), customer(), customer(), customer()]);
    const results = await Promise.all(auths.map((a) => book(a, provider.id, pkg.id, day(3))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('sets startsAt in India time on create and reschedule', async () => {
    const { provider, pkg } = await setup();
    const auth = await customer();
    const created = await book(auth, provider.id, pkg.id, day(5));
    expect(created.status).toBe(201);
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(row.startsAt?.toISOString()).toBe(`${day(5)}T04:30:00.000Z`);
    const moved = await request(app).post(`/api/bookings/${row.id}/reschedule`).set(auth).send({ bookingDate: day(6), bookingTime: '11:00 AM' });
    expect(moved.status).toBe(200);
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.startsAt?.toISOString()).toBe(`${day(6)}T05:30:00.000Z`);
  });

  it('refuses weekly off days and hides them from availability', async () => {
    const target = day(4);
    const { provider, pkg } = await setup({ weeklyOffDays: [weekdayOf(target)] });
    const auth = await customer();
    expect((await book(auth, provider.id, pkg.id, target)).status).toBe(400);
    const avail = await request(app).get(`/api/service-providers/${provider.id}/availability?date=${target}`);
    expect(avail.body.data.slots).toEqual([]);
    expect(avail.body.data.closedReason).toBeTruthy();
    expect((await book(auth, provider.id, pkg.id, day(5))).status).toBe(201);
  });

  it('refuses blocked dates, and the date disappears from the month view', async () => {
    const { provider, pkg } = await setup();
    const auth = await customer();
    const admin = await createUser('admin');
    const target = day(3);
    const add = await request(app).post(`/api/admin/service-providers/${provider.id}/blocked-dates`).set(admin.auth).send({ date: target, reason: 'Holiday' });
    expect(add.status).toBe(201);
    expect((await book(auth, provider.id, pkg.id, target)).status).toBe(400);
    const month = await request(app).get(`/api/service-providers/${provider.id}/availability/month?month=${target.slice(0, 7)}`);
    expect(month.body.data.days.find((d: { date: string }) => d.date === target).available).toBe(0);
    const del = await request(app).delete(`/api/admin/service-providers/${provider.id}/blocked-dates/${add.body.data.id}`).set(admin.auth);
    expect(del.status).toBe(200);
    expect((await book(auth, provider.id, pkg.id, target)).status).toBe(201);
  });

  it('enforces lead time and the advance limit', async () => {
    const lead = await setup({ leadTimeMinutes: 60 * 24 * 10 });
    const auth = await customer();
    expect((await book(auth, lead.provider.id, lead.pkg.id, day(3))).status).toBe(400);
    const far = await setup({ maxAdvanceDays: 2 });
    expect((await book(auth, far.provider.id, far.pkg.id, day(3))).status).toBe(400);
    const avail = await request(app).get(`/api/service-providers/${far.provider.id}/availability?date=${day(3)}`);
    expect(avail.body.data.slots).toEqual([]);
  });

  it('hides past slots for today', async () => {
    const { provider } = await setup({ leadTimeMinutes: 0, timeSlots: { create: [{ slotTime: '12:00 AM' }, { slotTime: '11:59 PM' }] } });
    const res = await request(app).get(`/api/service-providers/${provider.id}/availability?date=${todayDateOnly()}`);
    const slots = res.body.data.slots as { time: string; available: boolean }[];
    expect(slots.find((s) => s.time === '12:00 AM')?.available).toBe(false);
  });

  it('refuses a reschedule into a full slot', async () => {
    const { provider, pkg } = await setup();
    const a = await customer();
    const b = await customer();
    expect((await book(a, provider.id, pkg.id, day(3), '10:00 AM')).status).toBe(201);
    const mine = await book(b, provider.id, pkg.id, day(4), '10:00 AM');
    expect(mine.status).toBe(201);
    const move = await request(app).post(`/api/bookings/${mine.body.data.id}/reschedule`).set(b).send({ bookingDate: day(3), bookingTime: '10:00 AM' });
    expect(move.status).toBe(409);
    const free = await request(app).post(`/api/bookings/${mine.body.data.id}/reschedule`).set(b).send({ bookingDate: day(3), bookingTime: '11:00 AM' });
    expect(free.status).toBe(200);
  });

  it('reports remaining capacity per slot and bookings per slot to admin', async () => {
    const { provider, pkg } = await setup({ slotCapacity: 2 });
    const admin = await createUser('admin');
    expect((await book(await customer(), provider.id, pkg.id, day(3))).status).toBe(201);
    const avail = await request(app).get(`/api/service-providers/${provider.id}/availability?date=${day(3)}`);
    expect(avail.body.data.slots.find((s: { time: string }) => s.time === '10:00 AM').remaining).toBe(1);
    const view = await request(app).get(`/api/admin/service-providers/${provider.id}/slot-bookings?date=${day(3)}`).set(admin.auth);
    expect(view.body.data.slots.find((s: { time: string }) => s.time === '10:00 AM').booked).toBe(1);
  });

  it('unpaid online bookings release their slot after 30 minutes', async () => {
    const { provider, pkg } = await setup();
    const a = await customer();
    const first = await book(a, provider.id, pkg.id, day(3));
    expect(first.status).toBe(201);
    expect((await book(await customer(), provider.id, pkg.id, day(3))).status).toBe(409);

    expect((await expireUnpaidBookings()).cancelled).toBe(0); // too fresh
    await prisma.booking.update({ where: { id: first.body.data.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
    notifyBookingUpdate.mockClear();
    expect((await expireUnpaidBookings()).cancelled).toBe(1);
    expect(notifyBookingUpdate).toHaveBeenCalledTimes(1);
    expect((await book(await customer(), provider.id, pkg.id, day(3))).status).toBe(201);
  });

  it('does not expire paid bookings; legacy bookings without startsAt still count', async () => {
    const { provider, pkg } = await setup();
    const { user } = await createUser();
    await prisma.booking.create({
      data: {
        userId: user.id, bookingNumber: 'BK-LEGACY', providerId: provider.id, packageId: pkg.id,
        bookingDate: dateOnlyToUtcDate(day(3)), bookingTime: '10:00 AM', totalAmount: 1000,
        paymentStatus: 'paid', status: 'confirmed', createdAt: new Date(Date.now() - 3 * 3600_000),
      },
    });
    expect((await expireUnpaidBookings()).cancelled).toBe(0);
    expect((await book(await customer(), provider.id, pkg.id, day(3))).status).toBe(409);
    expect((await prisma.booking.findUniqueOrThrow({ where: { bookingNumber: 'BK-LEGACY' } })).status).toBe('confirmed');
  });
});
