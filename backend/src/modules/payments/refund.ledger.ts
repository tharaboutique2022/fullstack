import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { reportError } from '../../observability/sentry';
import { recordOrderEvent, SYSTEM_ACTOR } from '../orders/orderEvents';

/**
 * The refund ledger. Every refund of an order or booking is one `refunds` row; the running total lives on the
 * order or booking as `refundedTotal`.
 *
 *   reserve   -> conditional UPDATE adds the amount to refundedTotal only if it still fits under what was paid,
 *                and inserts a `pending` row (one transaction)
 *   Razorpay  -> called outside the transaction
 *   complete  -> row becomes issued / processed, paymentStatus becomes `refunded` only when the confirmed
 *                refunds add up to the full amount
 *   fail      -> row becomes failed and the reserved amount is given back
 *
 * Both the API call and the refund.processed / refund.failed webhooks use the same functions, so whichever
 * arrives first does the work and the other is a no-op.
 */

export type RefundKind = 'order' | 'booking';
type Tx = Prisma.TransactionClient;

const ACTIVE = ['pending', 'issued', 'processed'] as const;
const CONFIRMED = ['issued', 'processed'] as const;

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const inr = (value: number | string | { toString(): string }) => Number(value.toString());

const tableOf = (kind: RefundKind) => Prisma.raw(kind === 'order' ? '"orders"' : '"bookings"');
const targetField = (kind: RefundKind) => (kind === 'order' ? 'orderId' : 'bookingId');

export type Reservation = { ok: true; refundId: string } | { ok: false; reason: 'exceeds' | 'duplicate' };

/** Adds `amount` to the entity's refundedTotal if it fits under the amount paid, and creates the pending row. */
export async function reserveRefund(
  kind: RefundKind,
  entityId: string,
  amount: number,
  returnRequestId?: string | null
): Promise<Reservation> {
  const value = round2(amount);
  return prisma.$transaction(async (tx) => {
    if (returnRequestId) {
      // Two clicks on "refund" take turns on this lock; the second sees the first one's row.
      const locked = await tx.$queryRaw<Array<{ status: string }>>`SELECT status::text AS status FROM return_requests WHERE id = ${returnRequestId} FOR UPDATE`;
      // Only a received return can be refunded (a closed or already refunded one must not take money out).
      if (locked.length !== 1 || locked[0].status !== 'received') return { ok: false as const, reason: 'duplicate' as const };
      const active = await tx.refund.count({ where: { returnRequestId, status: { in: [...ACTIVE] } } });
      if (active > 0) return { ok: false as const, reason: 'duplicate' as const };
    }
    const changed = await tx.$executeRaw`
      UPDATE ${tableOf(kind)}
      SET "refunded_total" = "refunded_total" + ${value}::numeric
      WHERE "id" = ${entityId}
        AND "payment_status" = 'paid'::"PaymentStatus"
        AND "refunded_total" + ${value}::numeric <= "total_amount"`;
    if (changed !== 1) return { ok: false as const, reason: 'exceeds' as const };
    const row = await tx.refund.create({
      data: { [targetField(kind)]: entityId, returnRequestId: returnRequestId ?? null, amount: value, status: 'pending' },
    });
    return { ok: true as const, refundId: row.id };
  });
}

async function confirmedTotal(tx: Tx, kind: RefundKind, entityId: string): Promise<number> {
  const sum = await tx.refund.aggregate({
    where: { [targetField(kind)]: entityId, status: { in: [...CONFIRMED] } },
    _sum: { amount: true },
  });
  return inr(sum._sum.amount ?? 0);
}

async function readEntity(tx: Tx, kind: RefundKind, entityId: string) {
  return kind === 'order'
    ? tx.order.findUniqueOrThrow({ where: { id: entityId }, select: { totalAmount: true, refundedTotal: true, paymentStatus: true, refundId: true } })
    : tx.booking.findUniqueOrThrow({ where: { id: entityId }, select: { totalAmount: true, refundedTotal: true, paymentStatus: true, refundId: true } });
}

async function writeEntity(tx: Tx, kind: RefundKind, entityId: string, data: Record<string, unknown>) {
  if (kind === 'order') await tx.order.update({ where: { id: entityId }, data });
  else await tx.booking.update({ where: { id: entityId }, data });
}

/** The entity-side effects of a refund that Razorpay accepted. Runs once per refund, in the winner's transaction. */
async function applyAccepted(tx: Tx, kind: RefundKind, entityId: string, amount: number, razorpayRefundId: string) {
  const entity = await readEntity(tx, kind, entityId);
  const confirmed = await confirmedTotal(tx, kind, entityId);
  const total = inr(entity.totalAmount);
  const full = confirmed >= total;
  await writeEntity(tx, kind, entityId, {
    refundId: razorpayRefundId,
    refundedAt: new Date(),
    refundAmount: confirmed,
    refundError: null,
    ...(full ? { paymentStatus: 'refunded' } : {}),
  });
  if (kind === 'order') {
    await recordOrderEvent(tx, entityId, {
      ...SYSTEM_ACTOR,
      type: 'refunded',
      note: `Refund of ₹${amount.toFixed(2)} issued to the original payment method${
        confirmed < total ? ` (₹${confirmed.toFixed(2)} of ₹${total.toFixed(2)} refunded so far)` : confirmed > amount ? ' (now fully refunded)' : ''
      }`,
    });
  }
}

/**
 * Razorpay accepted (`issued`) or confirmed (`processed`) the refund. The first caller does the entity update and the
 * history event; later callers only move `issued` to `processed`.
 */
export async function completeRefund(refundRowId: string, razorpayRefundId: string, status: 'issued' | 'processed'): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.refund.findUnique({ where: { id: refundRowId } });
    if (!row) return;
    const kind: RefundKind = row.orderId ? 'order' : 'booking';
    const entityId = (row.orderId ?? row.bookingId)!;
    const amount = inr(row.amount);

    if (row.status === 'pending') {
      const { count } = await tx.refund.updateMany({
        where: { id: row.id, status: 'pending' },
        data: { status, razorpayRefundId, error: null },
      });
      if (count === 1) await applyAccepted(tx, kind, entityId, amount, razorpayRefundId);
      return;
    }
    if (row.status === 'issued' && status === 'processed') {
      await tx.refund.updateMany({ where: { id: row.id, status: 'issued' }, data: { status: 'processed' } });
      return;
    }
    if (row.status === 'failed') {
      // We recorded a failure (for example a timeout) but Razorpay did refund. Take the amount back into the total.
      const changed = await tx.$executeRaw`
        UPDATE ${tableOf(kind)}
        SET "refunded_total" = "refunded_total" + ${amount}::numeric
        WHERE "id" = ${entityId} AND "refunded_total" + ${amount}::numeric <= "total_amount"`;
      if (changed !== 1) {
        reportError(new Error(`Razorpay refund ${razorpayRefundId} succeeded after we recorded it as failed, and it no longer fits under the amount paid`), {
          area: 'refund',
          extra: { kind, entityId },
        });
        return;
      }
      await tx.refund.update({ where: { id: row.id }, data: { status, razorpayRefundId, error: null } });
      await applyAccepted(tx, kind, entityId, amount, razorpayRefundId);
    }
  });
}

/** The refund did not happen: mark the row failed and give the reserved amount back. Safe to call twice. */
export async function failRefund(refundRowId: string, message: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.refund.findUnique({ where: { id: refundRowId } });
    if (!row) return;
    const kind: RefundKind = row.orderId ? 'order' : 'booking';
    const entityId = (row.orderId ?? row.bookingId)!;
    const { count } = await tx.refund.updateMany({
      where: { id: row.id, status: { in: [...ACTIVE] } },
      data: { status: 'failed', error: message.slice(0, 500) },
    });
    if (count !== 1) return;

    const amount = inr(row.amount);
    await tx.$executeRaw`
      UPDATE ${tableOf(kind)}
      SET "refunded_total" = GREATEST("refunded_total" - ${amount}::numeric, 0)
      WHERE "id" = ${entityId}`;

    // A refund that failed after the return was marked refunded: reopen the return so the admin can retry.
    if (row.returnRequestId) {
      await tx.returnRequest.updateMany({
        where: { id: row.returnRequestId, status: 'refunded' },
        data: { status: 'received', refundedAt: null, refundAmount: null, shippingRefund: 0 },
      });
    }

    const entity = await readEntity(tx, kind, entityId);
    const confirmed = await confirmedTotal(tx, kind, entityId);
    const noneLeft = confirmed <= 0;
    await writeEntity(tx, kind, entityId, {
      refundError: message,
      ...(entity.paymentStatus === 'refunded' && confirmed < inr(entity.totalAmount) ? { paymentStatus: 'paid' } : {}),
      ...(row.razorpayRefundId && entity.refundId === row.razorpayRefundId ? { refundId: null } : {}),
      refundAmount: noneLeft ? null : confirmed,
      ...(noneLeft ? { refundedAt: null } : {}),
    });
  });
}

/**
 * A refund Razorpay made that we have no ledger row for (made from the Razorpay dashboard, or the row was lost).
 * Recorded as processed if it still fits under the amount paid; otherwise reported.
 */
export async function recordExternalRefund(kind: RefundKind, entityId: string, razorpayRefundId: string, amount: number): Promise<void> {
  const value = round2(amount);
  try {
    await prisma.$transaction(async (tx) => {
      const changed = await tx.$executeRaw`
        UPDATE ${tableOf(kind)}
        SET "refunded_total" = "refunded_total" + ${value}::numeric
        WHERE "id" = ${entityId}
          AND "payment_status" = 'paid'::"PaymentStatus"
          AND "refunded_total" + ${value}::numeric <= "total_amount"`;
      if (changed !== 1) {
        reportError(new Error(`Razorpay refund ${razorpayRefundId} of ₹${value} does not fit under the amount paid and was not added to the ledger`), {
          area: 'refund',
          extra: { kind, entityId },
        });
        return;
      }
      await tx.refund.create({
        data: { [targetField(kind)]: entityId, amount: value, status: 'processed', razorpayRefundId },
      });
      await applyAccepted(tx, kind, entityId, value, razorpayRefundId);
    });
  } catch (error) {
    // A concurrent webhook delivery inserted the same Razorpay refund first.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
    throw error;
  }
}
