import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
const notifyBookingReminder = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/services/notification.service', async (orig) => ({
  ...(await orig<typeof import('../src/services/notification.service')>()),
  notifyBookingReminder: (...args: unknown[]) => notifyBookingReminder(...args),
}));

import { dateOnlyToUtcDate, todayDateOnly } from '@ecomm/shared';
import { prisma } from '../src/config/prisma';
import { sendDueReminders } from '../src/services/reminder.service';
import { createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  notifyBookingReminder.mockClear();
});
afterAll(() => prisma.$disconnect());

const H = 3_600_000;
let seq = 0;

async function make(opts: { startsInH: number; createdAgoH: number; status?: 'confirmed' | 'cancelled' | 'no_show' }) {
  seq += 1;
  const { user } = await createUser();
  const category = await prisma.serviceCategory.create({ data: { name: `RM ${seq}`, slug: `rm-cat-${seq}-${Date.now()}` } });
  const provider = await prisma.serviceProvider.create({
    data: {
      categoryId: category.id,
      name: `RP ${seq}`,
      slug: `rm-prov-${seq}-${Date.now()}`,
      priceFrom: 1000,
      packages: { create: [{ name: 'Pkg', priceMin: 1000 }] },
    },
    include: { packages: true },
  });
  const now = Date.now();
  return prisma.booking.create({
    data: {
      userId: user.id,
      bookingNumber: `BK-RM-${now}-${seq}`,
      providerId: provider.id,
      packageId: provider.packages[0].id,
      bookingDate: dateOnlyToUtcDate(todayDateOnly()),
      bookingTime: '10:00 AM',
      startsAt: new Date(now + opts.startsInH * H),
      createdAt: new Date(now - opts.createdAgoH * H),
      totalAmount: 1000,
      status: opts.status ?? 'confirmed',
    },
  });
}

describe('booking reminders (task 3.8)', () => {
  it('sends the 24-hour reminder once and the 2-hour reminder once', async () => {
    const b = await make({ startsInH: 23, createdAgoH: 48 });
    expect(await sendDueReminders()).toEqual({ sent24: 1, sent2: 0 });
    expect(await sendDueReminders()).toEqual({ sent24: 0, sent2: 0 });

    const later = new Date(Date.now() + 21.5 * H);
    expect(await sendDueReminders(later)).toEqual({ sent24: 0, sent2: 1 });
    expect(await sendDueReminders(later)).toEqual({ sent24: 0, sent2: 0 });
    expect(notifyBookingReminder).toHaveBeenCalledTimes(2);
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.reminder24SentAt).not.toBeNull();
    expect(row.reminder2SentAt).not.toBeNull();
  });

  it('sends nothing for cancelled or no-show bookings', async () => {
    await make({ startsInH: 1, createdAgoH: 48, status: 'cancelled' });
    await make({ startsInH: 1, createdAgoH: 48, status: 'no_show' });
    expect(await sendDueReminders()).toEqual({ sent24: 0, sent2: 0 });
    expect(notifyBookingReminder).not.toHaveBeenCalled();
  });

  it('skips the 24-hour reminder for a booking made less than 24 hours ahead, but still sends the 2-hour one', async () => {
    const b = await make({ startsInH: 20, createdAgoH: 1 });
    expect(await sendDueReminders()).toEqual({ sent24: 0, sent2: 0 });
    expect(notifyBookingReminder).not.toHaveBeenCalled();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).reminder24SentAt).not.toBeNull();
    expect(await sendDueReminders(new Date(Date.now() + 19 * H))).toEqual({ sent24: 0, sent2: 1 });
  });

  it('sends only once when two job runs overlap', async () => {
    await make({ startsInH: 1, createdAgoH: 48 });
    const [a, b] = await Promise.all([sendDueReminders(), sendDueReminders()]);
    expect(a.sent2 + b.sent2).toBe(1);
    expect(notifyBookingReminder).toHaveBeenCalledTimes(1);
  });

  it('does not remind a booking that is not yet inside the window', async () => {
    await make({ startsInH: 30, createdAgoH: 48 });
    expect(await sendDueReminders()).toEqual({ sent24: 0, sent2: 0 });
  });

  it('flags reset on reschedule lets reminders send again', async () => {
    const b = await make({ startsInH: 23, createdAgoH: 48 });
    await sendDueReminders();
    await prisma.booking.update({ where: { id: b.id }, data: { reminder24SentAt: null, reminder2SentAt: null, startsAt: new Date(Date.now() + 22 * H) } });
    expect(await sendDueReminders()).toEqual({ sent24: 1, sent2: 0 });
  });
});
