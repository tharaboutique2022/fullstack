import { Prisma } from '@prisma/client';
import { BROADCAST_DAILY_LIMIT, type BroadcastSegment } from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { reportError } from '../../observability/sentry';
import { sendPushToUsers } from '../../services/push.service';

const DAY_MS = 86_400_000;
const PAGE = 500;

/** Customers who may be messaged: real, active accounts that switched "offers" on, within the segment. */
function recipientWhere(segment: BroadcastSegment, now: Date): Prisma.UserWhereInput {
  const base: Prisma.UserWhereInput = {
    role: 'user',
    deletedAt: null,
    deactivatedAt: null,
    notificationPreference: { is: { offers: true } },
  };
  const since = new Date(now.getTime() - 30 * DAY_MS);
  switch (segment) {
    case 'ordered_30d':
      return { ...base, orders: { some: { createdAt: { gte: since }, status: { not: 'cancelled' } } } };
    case 'no_order':
      return { ...base, orders: { none: { status: { not: 'cancelled' } } } };
    case 'booked':
      return { ...base, bookings: { some: { status: { not: 'cancelled' } } } };
    default:
      return base;
  }
}

export const countRecipients = (segment: BroadcastSegment, now = new Date()) =>
  prisma.user.count({ where: recipientWhere(segment, now) });

/** A test goes to the sender's own devices only and never counts toward the daily limit. */
export async function sendTest(adminId: string, input: { title: string; body: string }) {
  const devices = await prisma.pushToken.count({ where: { userId: adminId } });
  await sendPushToUsers([adminId], { title: input.title, body: input.body, data: { type: 'general' } });
  return { devices };
}

const istDayStart = (now: Date) => {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
};

/** Records the broadcast (at most 3 per India-time day, checked under a lock) and returns it; sending is separate. */
export async function createBroadcast(
  adminId: string,
  input: { title: string; body: string; segment: BroadcastSegment; alsoInApp: boolean },
  now = new Date()
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(5005)`;
    const today = await tx.broadcast.count({ where: { createdAt: { gte: istDayStart(now) } } });
    if (today >= BROADCAST_DAILY_LIMIT) {
      throw new AppError(`Only ${BROADCAST_DAILY_LIMIT} broadcasts can be sent per day. Try again tomorrow.`, 429, 'TOO_MANY_REQUESTS');
    }
    return tx.broadcast.create({ data: { ...input, createdBy: adminId } });
  });
}

/** Sends a recorded broadcast to its recipients, 500 customers at a time, and records the counts as it goes. */
export async function runBroadcast(id: string, now = new Date()): Promise<void> {
  // Claim the row in one statement, so that of two concurrent runs only one sends.
  const claim = await prisma.broadcast.updateMany({
    where: { id, status: 'sending', startedAt: null },
    data: { startedAt: new Date() },
  });
  if (!claim.count) return;
  try {
    const broadcast = await prisma.broadcast.findUniqueOrThrow({ where: { id } });
    const where = recipientWhere(broadcast.segment as BroadcastSegment, now);
    await prisma.broadcast.update({ where: { id }, data: { recipientCount: await prisma.user.count({ where }) } });
    let cursor: string | undefined;
    for (;;) {
      const users = await prisma.user.findMany({
        where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!users.length) break;
      cursor = users[users.length - 1].id;
      const ids = users.map((u) => u.id);
      const devices = await prisma.pushToken.count({ where: { userId: { in: ids } } });
      await sendPushToUsers(ids, { title: broadcast.title, body: broadcast.body, data: { type: 'general' } });
      let inApp = 0;
      if (broadcast.alsoInApp) {
        inApp = (
          await prisma.notification.createMany({
            data: ids.map((userId) => ({ userId, type: 'general' as const, title: broadcast.title, body: broadcast.body })),
          })
        ).count;
      }
      await prisma.broadcast.update({
        where: { id },
        data: {
          processedCount: { increment: ids.length },
          deviceCount: { increment: devices },
          inAppCount: { increment: inApp },
        },
      });
    }
    await prisma.broadcast.update({ where: { id }, data: { status: 'sent', completedAt: new Date() } });
  } catch (error) {
    reportError(error, { area: 'push', extra: { step: 'broadcast' } });
    await prisma.broadcast.update({
      where: { id },
      data: { status: 'failed', completedAt: new Date(), error: 'Sending stopped part way. See the counts for how far it got.' },
    });
  }
}

/** A restart can interrupt a send: such rows would otherwise say "sending" forever. */
export async function failInterruptedBroadcasts() {
  await prisma.broadcast.updateMany({
    where: { status: 'sending', createdAt: { lt: new Date(Date.now() - 60 * 60_000) } },
    data: { status: 'failed', completedAt: new Date(), error: 'Interrupted by a restart' },
  });
}

export async function listBroadcasts(query: { page: number; limit: number }) {
  const [rows, total] = await Promise.all([
    prisma.broadcast.findMany({ orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.broadcast.count(),
  ]);
  return {
    items: rows.map((b) => ({ ...b, createdAt: b.createdAt.toISOString(), completedAt: b.completedAt?.toISOString() ?? null })),
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) || 1 },
  };
}
