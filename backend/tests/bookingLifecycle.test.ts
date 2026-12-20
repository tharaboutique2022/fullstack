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
const sendProviderAlertEmail = vi.fn().mockResolvedValue({});
vi.mock('../src/services/email.service', async (orig) => ({
  ...(await orig<typeof import('../src/services/email.service')>()),
  sendProviderAlertEmail: (...args: unknown[]) => sendProviderAlertEmail(...args),
}));

import request from 'supertest';
import { addDaysToDateOnly, canTransitionBookingStatus, dateOnlyToUtcDate, todayDateOnly } from '@ecomm/shared';
import type { BookingStatus } from '@ecomm/shared';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { sendDailyDigest } from '../src/modules/bookings/bookingAlerts.service';
import { createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  notifyBookingUpdate.mockReset();
  sendProviderAlertEmail.mockClear();
});
afterAll(() => prisma.$disconnect());

const day = (n: number) => addDaysToDateOnly(todayDateOnly(), n);
let seq = 0;
const tick = () => new Promise((r) => setTimeout(r, 50));

async function setup(contactEmail: string | null = 'provider@example.com') {
  seq += 1;
  const category = await prisma.serviceCategory.create({ data: { name: `LC ${seq}`, slug: `lc-cat-${seq}-${Date.now()}` } });
  const provider = await prisma.serviceProvider.create({
    data: {
      categoryId: category.id,
      name: `LP ${seq}`,
      slug: `lc-prov-${seq}-${Date.now()}`,
      priceFrom: 1000,
      contactEmail,
      timeSlots: { create: ['10:00 AM', '11:00 AM', '12:00 PM', '01:00 PM'].map((slotTime, sortOrder) => ({ slotTime, sortOrder })) },
      packages: { create: [{ name: 'Pkg', priceMin: 1000 }] },
    },
    include: { packages: true },
  });
  return { provider, pkg: provider.packages[0] };
}

async function bookDirect(userId: string, providerId: string, packageId: string, status: BookingStatus, date: string, time = '10:00 AM', startsAt?: Date) {
  return prisma.booking.create({
    data: {
      userId,
      bookingNumber: `BK-LC-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      providerId,
      packageId,
      bookingDate: dateOnlyToUtcDate(date),
      bookingTime: time,
      startsAt: startsAt ?? new Date(Date.now() + 3 * 86_400_000),
      totalAmount: 1000,
      status,
    },
  });
}

describe('booking status transitions (task 3.7)', () => {
  const ALL: BookingStatus[] = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];
  const ALLOWED: Record<string, string[]> = {
    pending: ['confirmed', 'cancelled'],
    confirmed: ['completed', 'cancelled', 'no_show'],
  };

  it('shared map matches the rules', () => {
    for (const from of ALL) for (const to of ALL) {
      expect(canTransitionBookingStatus(from, to)).toBe((ALLOWED[from] ?? []).includes(to));
    }
  });

  it('enforces every transition on the admin endpoint (completed / no_show only after start)', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const { provider, pkg } = await setup();
    const past = new Date(Date.now() - 3_600_000);
    const future = new Date(Date.now() + 5 * 86_400_000);
    for (const from of ALL) {
      for (const to of ALL) {
        const startsAt = ['completed', 'no_show'].includes(to) ? past : future;
        const b = await bookDirect(user.id, provider.id, pkg.id, from, day(1), '10:00 AM', startsAt);
        const res = await request(app).patch(`/api/admin/bookings/${b.id}/status`).set(admin.auth).send({ status: to });
        if (canTransitionBookingStatus(from, to)) expect(res.status, `${from}->${to}`).toBe(200);
        else expect(res.status, `${from}->${to}`).toBe(400);
        await prisma.booking.delete({ where: { id: b.id } });
      }
    }
  });

  it('refuses completed / no_show before the start time', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const { provider, pkg } = await setup();
    const b = await bookDirect(user.id, provider.id, pkg.id, 'confirmed', day(2));
    for (const status of ['completed', 'no_show']) {
      const res = await request(app).patch(`/api/admin/bookings/${b.id}/status`).set(admin.auth).send({ status });
      expect(res.status).toBe(400);
    }
  });

  it('notifies the customer on a status change', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const { provider, pkg } = await setup();
    const b = await bookDirect(user.id, provider.id, pkg.id, 'pending', day(2));
    await request(app).patch(`/api/admin/bookings/${b.id}/status`).set(admin.auth).send({ status: 'confirmed' });
    expect(notifyBookingUpdate).toHaveBeenCalledTimes(1);
    await tick();
    expect(sendProviderAlertEmail).toHaveBeenCalledTimes(1); // provider told about the newly confirmed booking
  });
});

describe('reschedule limits and provider emails (task 3.7)', () => {
  it('allows two reschedules, refuses the third, emails the provider, then cancel emails too', async () => {
    const { auth } = await createUser();
    const { provider, pkg } = await setup();
    const created = await request(app).post('/api/bookings').set(auth).send({
      providerId: provider.id, packageId: pkg.id, bookingDate: day(5), bookingTime: '10:00 AM', contactPhone: '9876543210',
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    await prisma.booking.update({ where: { id }, data: { status: 'confirmed' } });

    const r1 = await request(app).post(`/api/bookings/${id}/reschedule`).set(auth).send({ bookingDate: day(5), bookingTime: '11:00 AM' });
    expect(r1.status).toBe(200);
    expect(r1.body.data.rescheduleCount).toBe(1);
    const r2 = await request(app).post(`/api/bookings/${id}/reschedule`).set(auth).send({ bookingDate: day(5), bookingTime: '12:00 PM' });
    expect(r2.status).toBe(200);
    expect(r2.body.data.canReschedule).toBe(false);
    const r3 = await request(app).post(`/api/bookings/${id}/reschedule`).set(auth).send({ bookingDate: day(5), bookingTime: '01:00 PM' });
    expect(r3.status).toBe(400);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id } })).rescheduleCount).toBe(2);
    await tick();
    expect(sendProviderAlertEmail).toHaveBeenCalledTimes(2);
    expect(String(sendProviderAlertEmail.mock.calls[0][1])).toContain('rescheduled');

    const cancel = await request(app).post(`/api/bookings/${id}/cancel`).set(auth).send({ reason: 'Changed my mind' });
    expect(cancel.status).toBe(200);
    await tick();
    expect(sendProviderAlertEmail).toHaveBeenCalledTimes(3);
    expect(String(sendProviderAlertEmail.mock.calls[2][1])).toContain('cancelled');
  });

  it('refuses a reschedule inside 24 hours of the original slot', async () => {
    const { user, auth } = await createUser();
    const { provider, pkg } = await setup();
    const b = await bookDirect(user.id, provider.id, pkg.id, 'confirmed', day(0), '10:00 AM', new Date(Date.now() + 3_600_000));
    const res = await request(app).post(`/api/bookings/${b.id}/reschedule`).set(auth).send({ bookingDate: day(4), bookingTime: '11:00 AM' });
    expect(res.status).toBe(400);
  });

  it('does not email when the provider has no contact address', async () => {
    const { auth } = await createUser();
    const { provider, pkg } = await setup(null);
    const created = await request(app).post('/api/bookings').set(auth).send({
      providerId: provider.id, packageId: pkg.id, bookingDate: day(5), bookingTime: '10:00 AM', contactPhone: '9876543210',
    });
    await request(app).post(`/api/bookings/${created.body.data.id}/cancel`).set(auth).send({ reason: 'Changed my mind' });
    await tick();
    expect(sendProviderAlertEmail).not.toHaveBeenCalled();
  });
});

describe('daily digest and today view (task 3.7)', () => {
  it('sends the digest once even when called repeatedly or in parallel, and not before 07:00 IST', async () => {
    const { user } = await createUser();
    const { provider, pkg } = await setup();
    const todayStr = todayDateOnly();
    await bookDirect(user.id, provider.id, pkg.id, 'confirmed', todayStr, '10:00 AM');

    // 06:59 IST = 01:29 UTC
    const early = new Date(`${todayStr}T01:29:00Z`);
    expect((await sendDailyDigest(early)).ran).toBe(false);

    const at7 = new Date(`${todayStr}T01:30:00Z`);
    const results = await Promise.all([sendDailyDigest(at7), sendDailyDigest(at7), sendDailyDigest(at7)]);
    expect(results.filter((r) => r.ran)).toHaveLength(1);
    expect(sendProviderAlertEmail).toHaveBeenCalledTimes(1);
    expect((await sendDailyDigest(new Date(`${todayStr}T10:00:00Z`))).ran).toBe(false);
    expect(await prisma.digestRun.count()).toBe(1);
  });

  it("lists today's bookings for admins only", async () => {
    const admin = await createUser('admin');
    const { user, auth } = await createUser();
    const { provider, pkg } = await setup();
    await bookDirect(user.id, provider.id, pkg.id, 'confirmed', todayDateOnly(), '11:00 AM');
    await bookDirect(user.id, provider.id, pkg.id, 'cancelled', todayDateOnly(), '12:00 PM');
    await bookDirect(user.id, provider.id, pkg.id, 'confirmed', day(1), '10:00 AM');
    const res = await request(app).get('/api/admin/bookings/today').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
    expect((await request(app).get('/api/admin/bookings/today').set(auth)).status).toBe(403);
  });
});
