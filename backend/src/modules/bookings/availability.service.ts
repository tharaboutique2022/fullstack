import type { Prisma } from '@prisma/client';
import {
  addDaysToDateOnly,
  appointmentStartsAt,
  dateOnlyToUtcDate,
  isDateOnlyString,
  parseDateOnly,
  parseSlotMinutes,
  todayDateOnly,
} from '@ecomm/shared';
import { AppError } from '../../errors/AppError';
import { prisma } from '../../config/prisma';

type Tx = Prisma.TransactionClient;

type ProviderRules = {
  id: string;
  slotCapacity: number;
  weeklyOffDays: number[];
  leadTimeMinutes: number;
  maxAdvanceDays: number;
};

export type SlotAvailability = { time: string; available: boolean; remaining: number };

function weekday(dateOnly: string): number {
  const { year, month, day } = parseDateOnly(dateOnly);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = Sunday
}

/** Why a whole day cannot be booked, or null when it can. Past dates count as out of range. */
function dayClosedReason(rules: ProviderRules, dateOnly: string, blocked: Set<string>, now: Date): string | null {
  const today = todayDateOnly();
  if (dateOnly < today) return 'This date has passed';
  if (dateOnly > addDaysToDateOnly(today, rules.maxAdvanceDays)) {
    return `Bookings open up to ${rules.maxAdvanceDays} days ahead`;
  }
  if (rules.weeklyOffDays.includes(weekday(dateOnly))) return 'Closed on this day';
  if (blocked.has(dateOnly)) return 'This date is not available';
  void now;
  return null;
}

function slotTooSoon(rules: ProviderRules, dateOnly: string, time: string, now: Date): boolean {
  const starts = appointmentStartsAt(dateOnly, time).getTime();
  return starts < now.getTime() + rules.leadTimeMinutes * 60_000;
}

async function loadProvider(providerId: string, activeOnly = true) {
  const provider = await prisma.serviceProvider.findFirst({
    where: { id: providerId, ...(activeOnly ? { isActive: true } : {}) },
    include: { timeSlots: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } } },
  });
  if (!provider) throw AppError.notFound('Service provider not found');
  return provider;
}

async function blockedSet(providerId: string, from: string, to: string): Promise<Set<string>> {
  const rows = await prisma.blockedDate.findMany({
    where: { providerId, date: { gte: dateOnlyToUtcDate(from), lte: dateOnlyToUtcDate(to) } },
    select: { date: true },
  });
  return new Set(rows.map((r) => r.date.toISOString().slice(0, 10)));
}

async function takenBySlot(providerId: string, from: string, to: string) {
  const rows = await prisma.booking.groupBy({
    by: ['bookingDate', 'bookingTime'],
    where: {
      providerId,
      status: { not: 'cancelled' },
      bookingDate: { gte: dateOnlyToUtcDate(from), lte: dateOnlyToUtcDate(to) },
    },
    _count: { _all: true },
  });
  const map = new Map<string, number>();
  for (const r of rows) map.set(`${r.bookingDate.toISOString().slice(0, 10)}|${r.bookingTime}`, r._count._all);
  return map;
}

function computeDay(
  provider: Awaited<ReturnType<typeof loadProvider>>,
  dateOnly: string,
  blocked: Set<string>,
  taken: Map<string, number>,
  now: Date
): SlotAvailability[] {
  if (dayClosedReason(provider, dateOnly, blocked, now)) return [];
  return provider.timeSlots
    .filter((slot) => parseSlotMinutes(slot.slotTime) !== null)
    .map((slot) => {
      const used = taken.get(`${dateOnly}|${slot.slotTime}`) ?? 0;
      const remaining = Math.max(0, provider.slotCapacity - used);
      const available = remaining > 0 && !slotTooSoon(provider, dateOnly, slot.slotTime, now);
      return { time: slot.slotTime, available, remaining: available ? remaining : 0 };
    });
}

export async function getDayAvailability(providerId: string, dateOnly: string, now = new Date()) {
  if (!isDateOnlyString(dateOnly)) throw AppError.badRequest('Invalid date');
  const provider = await loadProvider(providerId);
  const [blocked, taken] = await Promise.all([
    blockedSet(providerId, dateOnly, dateOnly),
    takenBySlot(providerId, dateOnly, dateOnly),
  ]);
  return {
    date: dateOnly,
    closedReason: dayClosedReason(provider, dateOnly, blocked, now),
    slots: computeDay(provider, dateOnly, blocked, taken, now),
  };
}

export async function getMonthAvailability(providerId: string, month: string, now = new Date()) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw AppError.badRequest('Invalid month');
  const provider = await loadProvider(providerId);
  const first = `${month}-01`;
  if (!isDateOnlyString(first)) throw AppError.badRequest('Invalid month');
  const { year, month: m } = parseDateOnly(first);
  const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const last = `${month}-${String(daysInMonth).padStart(2, '0')}`;
  const [blocked, taken] = await Promise.all([
    blockedSet(providerId, first, last),
    takenBySlot(providerId, first, last),
  ]);
  const days: { date: string; available: number }[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const slots = computeDay(provider, date, blocked, taken, now);
    days.push({ date, available: slots.filter((s) => s.available).length });
  }
  return { month, days };
}

/**
 * Inside a transaction: takes the advisory lock for provider + date + time, then checks every rule and
 * recounts bookings against capacity. Throws a 409 when the slot is full. `excludeBookingId` is the booking
 * being rescheduled (it does not count against itself).
 */
export async function reserveSlotInTx(
  tx: Tx,
  providerId: string,
  dateOnly: string,
  time: string,
  excludeBookingId?: string,
  now = new Date()
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${providerId}|${dateOnly}|${time}`}))`;

  const provider = await tx.serviceProvider.findFirst({
    where: { id: providerId, isActive: true },
    include: { timeSlots: { where: { isActive: true, slotTime: time } } },
  });
  if (!provider) throw AppError.notFound('Service provider not found');
  if (!provider.timeSlots.length) throw AppError.badRequest('Selected time slot is not available');

  const blockedRow = await tx.blockedDate.findUnique({
    where: { providerId_date: { providerId, date: dateOnlyToUtcDate(dateOnly) } },
  });
  const closed = dayClosedReason(provider, dateOnly, new Set(blockedRow ? [dateOnly] : []), now);
  if (closed) throw AppError.badRequest(closed);
  if (slotTooSoon(provider, dateOnly, time, now)) {
    throw AppError.badRequest('This time slot is no longer available. Please pick a later one.');
  }

  const used = await tx.booking.count({
    where: {
      providerId,
      bookingDate: dateOnlyToUtcDate(dateOnly),
      bookingTime: time,
      status: { not: 'cancelled' },
      ...(excludeBookingId ? { NOT: { id: excludeBookingId } } : {}),
    },
  });
  if (used >= provider.slotCapacity) throw AppError.conflict('This time slot is already booked');
}

export async function listBlockedDates(providerId: string) {
  const rows = await prisma.blockedDate.findMany({
    where: { providerId, date: { gte: dateOnlyToUtcDate(todayDateOnly()) } },
    orderBy: { date: 'asc' },
  });
  return rows.map((r) => ({ id: r.id, date: r.date.toISOString().slice(0, 10), reason: r.reason }));
}

export async function addBlockedDate(providerId: string, dateOnly: string, reason?: string | null) {
  if (!isDateOnlyString(dateOnly)) throw AppError.badRequest('Invalid date');
  const provider = await prisma.serviceProvider.findUnique({ where: { id: providerId }, select: { id: true } });
  if (!provider) throw AppError.notFound('Service provider not found');
  const date = dateOnlyToUtcDate(dateOnly);
  const row = await prisma.blockedDate.upsert({
    where: { providerId_date: { providerId, date } },
    update: { reason: reason ?? null },
    create: { providerId, date, reason: reason ?? null },
  });
  return { id: row.id, date: dateOnly, reason: row.reason };
}

export async function removeBlockedDate(providerId: string, blockedId: string) {
  const { count } = await prisma.blockedDate.deleteMany({ where: { id: blockedId, providerId } });
  if (!count) throw AppError.notFound('Blocked date not found');
}

/** Admin view: bookings per slot for one date. */
export async function getSlotBookings(providerId: string, dateOnly: string) {
  if (!isDateOnlyString(dateOnly)) throw AppError.badRequest('Invalid date');
  const provider = await loadProvider(providerId, false);
  const bookings = await prisma.booking.findMany({
    where: { providerId, bookingDate: dateOnlyToUtcDate(dateOnly), status: { not: 'cancelled' } },
    select: { id: true, bookingNumber: true, bookingTime: true, status: true, user: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return {
    date: dateOnly,
    capacity: provider.slotCapacity,
    slots: provider.timeSlots.map((slot) => {
      const rows = bookings.filter((b) => b.bookingTime === slot.slotTime);
      return {
        time: slot.slotTime,
        booked: rows.length,
        bookings: rows.map((b) => ({ id: b.id, bookingNumber: b.bookingNumber, status: b.status, customer: b.user.name })),
      };
    }),
  };
}
