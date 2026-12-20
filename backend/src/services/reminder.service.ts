import { toDateOnlyString } from '@ecomm/shared';
import { prisma } from '../config/prisma';
import { reportError } from '../observability/sentry';
import { logger } from '../utils/logger';
import { notifyBookingReminder } from './notification.service';

const HOUR = 3_600_000;
const BATCH = 100;

export type ReminderResult = { sent24: number; sent2: number };

type Kind = 24 | 2;

async function remind(kind: Kind, now: Date): Promise<number> {
  const horizon = new Date(now.getTime() + kind * HOUR);
  const flag = kind === 24 ? 'reminder24SentAt' : 'reminder2SentAt';
  // The 24-hour reminder is pointless once the 2-hour window has begun; that one covers it.
  const lower = new Date(now.getTime() + (kind === 24 ? 2 : 0) * HOUR);

  const candidates = await prisma.booking.findMany({
    where: { status: 'confirmed', [flag]: null, startsAt: { gt: lower, lte: horizon } },
    select: { id: true, startsAt: true, createdAt: true },
    orderBy: { startsAt: 'asc' },
    take: BATCH,
  });

  let sent = 0;
  for (const c of candidates) {
    // Booked less than 24 hours ahead: the customer already knows, skip the 24-hour reminder (and flag it so it is not re-selected).
    const lateBooking = kind === 24 && c.startsAt!.getTime() - c.createdAt.getTime() < 24 * HOUR;

    // Claim with a conditional update: only one instance can flip the flag, so only one sends.
    const { count } = await prisma.booking.updateMany({
      where: { id: c.id, status: 'confirmed', [flag]: null, startsAt: c.startsAt },
      data: { [flag]: now },
    });
    if (count !== 1 || lateBooking) continue;

    try {
      const booking = await prisma.booking.findUnique({
        where: { id: c.id },
        include: { user: { select: { id: true, email: true } }, package: { select: { name: true } } },
      });
      if (!booking) continue;
      const when = `${toDateOnlyString({
        year: booking.bookingDate.getUTCFullYear(),
        month: booking.bookingDate.getUTCMonth() + 1,
        day: booking.bookingDate.getUTCDate(),
      })} at ${booking.bookingTime}`;
      await notifyBookingReminder(
        booking.user.id,
        booking.user.email,
        booking.bookingNumber,
        kind === 24 ? 'Appointment tomorrow' : 'Appointment in 2 hours',
        `Reminder: ${booking.package.name} on ${when}.`,
        booking.id
      );
      sent += 1;
    } catch (error) {
      reportError(error, { area: 'notification', extra: { step: 'reminder', kind } });
    }
  }
  return sent;
}

/** Sends due 24-hour and 2-hour reminders, each at most once per booking. `now` is injectable for tests. */
export async function sendDueReminders(now: Date = new Date()): Promise<ReminderResult> {
  const sent2 = await remind(2, now);
  const sent24 = await remind(24, now);
  return { sent24, sent2 };
}

let running = false;

export function startReminderJob(): () => void {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await sendDueReminders();
      if (r.sent24 || r.sent2) logger.info(`[booking-reminders] sent ${r.sent24} x 24h, ${r.sent2} x 2h`);
    } catch (error) {
      reportError(error, { area: 'notification' });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 5 * 60_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
