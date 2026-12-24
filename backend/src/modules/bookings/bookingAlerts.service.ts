import { toDateOnlyString, dateOnlyToUtcDate } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { reportError } from '../../observability/sentry';
import { sendProviderAlertEmail } from '../../services/email.service';
import { logger } from '../../utils/logger';

export type ProviderAlertEvent = 'new' | 'cancelled' | 'rescheduled';

const DIGEST_KIND = 'booking_digest';
const DIGEST_HOUR_IST = 7;

function dateLabel(bookingDate: Date): string {
  return toDateOnlyString({
    year: bookingDate.getUTCFullYear(),
    month: bookingDate.getUTCMonth() + 1,
    day: bookingDate.getUTCDate(),
  });
}

/**
 * Emails the provider's contact address about a booking change. Call it after the change has committed.
 * Never throws; a provider without a contact email is simply skipped. The customer's phone is not included.
 */
export async function alertProvider(bookingId: string, event: ProviderAlertEvent, detail?: string): Promise<void> {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { provider: true, package: true, user: { select: { name: true } } },
    });
    if (!booking?.provider.contactEmail) return;

    const verb = event === 'new' ? 'New booking' : event === 'cancelled' ? 'Booking cancelled' : 'Booking rescheduled';
    const lines = [
      `${verb}: ${booking.bookingNumber}`,
      `Service: ${booking.package.name}`,
      `Customer: ${booking.user.name}`,
      `When: ${dateLabel(booking.bookingDate)} at ${booking.bookingTime}`,
      ...(detail ? [detail] : []),
    ];
    await sendProviderAlertEmail(booking.provider.contactEmail, `${verb.toLowerCase()} ${booking.bookingNumber}`, lines.join('\n'));
  } catch (error) {
    reportError(error, { area: 'email', extra: { event } });
  }
}

/** Current India-time clock parts (Asia/Kolkata has no DST). */
function istHour(now: Date): number {
  return new Date(now.getTime() + (5 * 60 + 30) * 60_000).getUTCHours();
}

export type DigestResult = { ran: boolean; emails: number };

/**
 * Sends each provider their bookings for today, once per day, from 07:00 India time onward.
 * The DigestRun unique key (kind + date) is claimed first, so several instances send it only once.
 */
export async function sendDailyDigest(now: Date = new Date()): Promise<DigestResult> {
  if (istHour(now) < DIGEST_HOUR_IST) return { ran: false, emails: 0 };
  const ist = new Date(now.getTime() + (5 * 60 + 30) * 60_000);
  const today = toDateOnlyString({ year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1, day: ist.getUTCDate() });

  // skipDuplicates makes the claim a no-op (count 0) when today's row exists, with no thrown error or Prisma log line.
  const claimed = await prisma.digestRun.createMany({
    data: [{ kind: DIGEST_KIND, runDate: today }],
    skipDuplicates: true,
  });
  if (claimed.count === 0) return { ran: false, emails: 0 };

  const bookings = await prisma.booking.findMany({
    where: {
      bookingDate: dateOnlyToUtcDate(today),
      status: { in: ['pending', 'confirmed'] },
      provider: { contactEmail: { not: null } },
    },
    include: { provider: true, package: true, user: { select: { name: true } } },
    orderBy: [{ startsAt: 'asc' }, { bookingTime: 'asc' }],
  });

  const byProvider = new Map<string, typeof bookings>();
  for (const booking of bookings) {
    const list = byProvider.get(booking.providerId) ?? [];
    list.push(booking);
    byProvider.set(booking.providerId, list);
  }

  let emails = 0;
  for (const list of byProvider.values()) {
    try {
      const lines = list.map((b) => `${b.bookingTime} - ${b.package.name} - ${b.user.name} (${b.bookingNumber}, ${b.status})`);
      await sendProviderAlertEmail(
        list[0].provider.contactEmail!,
        `bookings for ${today}`,
        `Today's bookings (${list.length}):\n${lines.join('\n')}`
      );
      emails += 1;
    } catch (error) {
      reportError(error, { area: 'email' });
    }
  }
  return { ran: true, emails };
}

let running = false;

/** Checks every 5 minutes whether today's digest is due. */
export function startDailyDigestJob(): () => void {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await sendDailyDigest();
      if (result.ran) logger.info(`[booking-digest] sent ${result.emails} email(s)`);
    } catch (error) {
      reportError(error, { area: 'email' });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 5 * 60_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
