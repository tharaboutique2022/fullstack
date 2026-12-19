import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { reportError } from '../observability/sentry';
import { logger } from '../utils/logger';
import {
  fetchRazorpayPayment,
  listRazorpayPayments,
  listRazorpayRefunds,
  type RazorpayPaymentRow,
} from '../modules/payments/razorpay.service';
import { sendEmail } from './email.service';

/** How far back Razorpay is compared with our records. */
export const RECONCILIATION_WINDOW_HOURS = 72;
/** Webhooks and refunds are asynchronous: anything younger than this is not judged yet. */
export const RECONCILIATION_GRACE_MINUTES = 15;
const RUN_LOCK_MINUTES = 10;

export type IssueKind =
  | 'captured_no_paid_entity'
  | 'paid_no_captured_payment'
  | 'cancelled_paid_no_refund'
  | 'refund_error'
  | 'extra_payment_not_refunded'
  | 'refund_not_recorded'
  | 'refund_unmatched'
  | 'refund_failed_at_razorpay';

export const ISSUE_LABELS: Record<IssueKind, string> = {
  captured_no_paid_entity: 'Money captured at Razorpay but no paid order or booking',
  paid_no_captured_payment: 'Marked paid here but Razorpay has no captured payment',
  cancelled_paid_no_refund: 'Cancelled after payment but not refunded',
  refund_error: 'Refund failed (needs retry)',
  extra_payment_not_refunded: 'Duplicate payment not refunded',
  refund_not_recorded: 'Razorpay refunded a payment we did not record as refunded',
  refund_unmatched: 'Razorpay refund for a payment we do not know',
  refund_failed_at_razorpay: 'Razorpay reports a refund as failed',
};

interface Candidate {
  dedupeKey: string;
  kind: IssueKind;
  entityType?: 'order' | 'booking';
  entityId?: string;
  razorpayPaymentId?: string;
  amount?: number;
  detail: string;
}

const paise = (value: number | string | null | undefined) => Number(value ?? 0);
const rupees = (value: number | string | null | undefined) => Math.round(paise(value)) / 100;
const money = (value: { toString(): string } | null | undefined) => (value == null ? undefined : Number(value.toString()));

/** Payment is money we hold (or held and returned) at Razorpay. */
const isCapturedLike = (p: RazorpayPaymentRow) => p.status === 'captured' || p.status === 'refunded';
const isFullyRefunded = (p: RazorpayPaymentRow) =>
  p.status === 'refunded' || p.refund_status === 'full' || (paise(p.amount_refunded) > 0 && paise(p.amount_refunded) >= paise(p.amount));

export interface ReconciliationOutcome {
  runId: string;
  paymentsChecked: number;
  refundsChecked: number;
  openIssues: number;
  newIssues: number;
  emailSent: boolean;
}

/** Finds every mismatch between Razorpay and our database. Pure reads of our data plus Razorpay reads; writes nothing. */
export async function findPaymentMismatches(now: Date): Promise<{
  candidates: Candidate[];
  paymentsChecked: number;
  refundsChecked: number;
}> {
  const from = new Date(now.getTime() - RECONCILIATION_WINDOW_HOURS * 3600_000);
  const graceCutoff = new Date(now.getTime() - RECONCILIATION_GRACE_MINUTES * 60_000);

  const [payments, refunds] = await Promise.all([listRazorpayPayments(from, now), listRazorpayRefunds(from, now)]);
  const paymentById = new Map(payments.map((p) => [p.id, p]));
  const candidates: Candidate[] = [];

  const paymentIds = [...new Set([...payments.map((p) => p.id), ...refunds.map((r) => r.payment_id)])];
  const razorpayOrderIds = [...new Set(payments.map((p) => p.order_id).filter((id): id is string => Boolean(id)))];

  const [ordersByRef, bookingsByRef, extras, ordersByTxn, bookingsByTxn] = await Promise.all([
    prisma.order.findMany({ where: { paymentRef: { in: paymentIds } } }),
    prisma.booking.findMany({ where: { paymentRef: { in: paymentIds } } }),
    prisma.extraPaymentRefund.findMany({ where: { paymentId: { in: paymentIds } } }),
    prisma.order.findMany({ where: { paymentTxnId: { in: razorpayOrderIds } } }),
    prisma.booking.findMany({ where: { paymentTxnId: { in: razorpayOrderIds } } }),
  ]);
  const orderByRef = new Map(ordersByRef.map((o) => [o.paymentRef!, o]));
  const bookingByRef = new Map(bookingsByRef.map((b) => [b.paymentRef!, b]));
  const extraByPayment = new Map(extras.map((e) => [e.paymentId, e]));

  // 1. Captured at Razorpay, nothing on our side owns the money.
  for (const p of payments) {
    if (!isCapturedLike(p) || isFullyRefunded(p)) continue;
    if (p.created_at * 1000 > graceCutoff.getTime()) continue;
    if (orderByRef.has(p.id) || bookingByRef.has(p.id) || extraByPayment.has(p.id)) continue;

    const order = ordersByTxn.find((o) => o.paymentTxnId === p.order_id);
    const booking = bookingsByTxn.find((b) => b.paymentTxnId === p.order_id);
    const target = order ? `order ${order.orderNumber} (${order.paymentStatus})` : booking ? `booking ${booking.bookingNumber} (${booking.paymentStatus})` : 'no matching order or booking';
    candidates.push({
      dedupeKey: `captured_no_paid_entity:${p.id}`,
      kind: 'captured_no_paid_entity',
      entityType: order ? 'order' : booking ? 'booking' : undefined,
      entityId: order?.id ?? booking?.id,
      razorpayPaymentId: p.id,
      amount: rupees(p.amount),
      detail: `Payment ${p.id} of ₹${rupees(p.amount)} is captured at Razorpay; ${target}.`,
    });
  }

  // 2. Marked paid here, but Razorpay does not hold a captured payment for it.
  const paidWhere = {
    paymentMethod: 'online' as const,
    paymentStatus: { in: ['paid', 'refunded'] as ('paid' | 'refunded')[] },
    paidAt: { gte: from, lte: graceCutoff },
  };
  const [paidOrders, paidBookings] = await Promise.all([
    prisma.order.findMany({ where: paidWhere }),
    prisma.booking.findMany({ where: paidWhere }),
  ]);
  const paidEntities = [
    ...paidOrders.map((o) => ({ type: 'order' as const, id: o.id, number: o.orderNumber, ref: o.paymentRef, total: money(o.totalAmount) })),
    ...paidBookings.map((b) => ({ type: 'booking' as const, id: b.id, number: b.bookingNumber, ref: b.paymentRef, total: money(b.totalAmount) })),
  ];
  for (const e of paidEntities) {
    let problem: string | null = null;
    if (!e.ref) {
      problem = 'it has no Razorpay payment reference';
    } else {
      let payment = paymentById.get(e.ref);
      if (!payment) {
        try {
          payment = (await fetchRazorpayPayment(e.ref)) as unknown as RazorpayPaymentRow;
        } catch {
          problem = `payment ${e.ref} was not found at Razorpay`;
        }
      }
      if (payment && !isCapturedLike(payment)) problem = `payment ${e.ref} is "${payment.status}" at Razorpay, not captured`;
    }
    if (problem) {
      candidates.push({
        dedupeKey: `paid_no_captured_payment:${e.type}:${e.id}`,
        kind: 'paid_no_captured_payment',
        entityType: e.type,
        entityId: e.id,
        razorpayPaymentId: e.ref ?? undefined,
        amount: e.total,
        detail: `${e.type} ${e.number} is marked paid but ${problem}.`,
      });
    }
  }

  // 3. Cancelled after payment with no refund (not judged until the cancel flow had time to refund).
  const cancelledWhere = {
    status: 'cancelled' as const,
    paymentMethod: 'online' as const,
    paymentStatus: 'paid' as const,
    refundId: null,
    refundError: null, // those are listed under "refund failed"
    updatedAt: { lte: graceCutoff },
  };
  const [cancelledOrders, cancelledBookings] = await Promise.all([
    prisma.order.findMany({ where: cancelledWhere }),
    prisma.booking.findMany({ where: cancelledWhere }),
  ]);
  for (const o of cancelledOrders) {
    candidates.push({
      dedupeKey: `cancelled_paid_no_refund:order:${o.id}`,
      kind: 'cancelled_paid_no_refund',
      entityType: 'order',
      entityId: o.id,
      razorpayPaymentId: o.paymentRef ?? undefined,
      amount: money(o.totalAmount),
      detail: `Order ${o.orderNumber} is cancelled and was paid, but no refund is recorded.`,
    });
  }
  for (const b of cancelledBookings) {
    candidates.push({
      dedupeKey: `cancelled_paid_no_refund:booking:${b.id}`,
      kind: 'cancelled_paid_no_refund',
      entityType: 'booking',
      entityId: b.id,
      razorpayPaymentId: b.paymentRef ?? undefined,
      amount: money(b.totalAmount),
      detail: `Booking ${b.bookingNumber} is cancelled and was paid, but no refund is recorded.`,
    });
  }

  // 4. Refund attempts that failed and are waiting for a retry.
  const [errorOrders, errorBookings] = await Promise.all([
    prisma.order.findMany({ where: { refundError: { not: null } } }),
    prisma.booking.findMany({ where: { refundError: { not: null } } }),
  ]);
  for (const o of errorOrders) {
    candidates.push({
      dedupeKey: `refund_error:order:${o.id}`,
      kind: 'refund_error',
      entityType: 'order',
      entityId: o.id,
      razorpayPaymentId: o.paymentRef ?? undefined,
      amount: money(o.totalAmount),
      detail: `Refund for order ${o.orderNumber} failed: ${o.refundError}`,
    });
  }
  for (const b of errorBookings) {
    candidates.push({
      dedupeKey: `refund_error:booking:${b.id}`,
      kind: 'refund_error',
      entityType: 'booking',
      entityId: b.id,
      razorpayPaymentId: b.paymentRef ?? undefined,
      amount: money(b.totalAmount),
      detail: `Refund for booking ${b.bookingNumber} failed: ${b.refundError}`,
    });
  }

  // 5. Duplicate payments that were not (yet) given back.
  const unrefundedExtras = await prisma.extraPaymentRefund.findMany({ where: { refundId: null } });
  for (const x of unrefundedExtras) {
    candidates.push({
      dedupeKey: `extra_payment_not_refunded:${x.paymentId}`,
      kind: 'extra_payment_not_refunded',
      entityType: x.orderId ? 'order' : 'booking',
      entityId: x.orderId ?? x.bookingId ?? undefined,
      razorpayPaymentId: x.paymentId,
      amount: money(x.amount),
      detail: `Extra payment ${x.paymentId} of ₹${money(x.amount)} has not been refunded${x.error ? `: ${x.error}` : ''}.`,
    });
  }

  // 6. Refunds Razorpay made, compared with what we recorded. Partial refunds are normal (returns), so the check is
  //    "is this refund in the ledger", not "is the order fully refunded".
  const ledgerRows = await prisma.refund.findMany({ where: { razorpayRefundId: { in: refunds.map((r) => r.id) } }, select: { razorpayRefundId: true } });
  const inLedger = new Set(ledgerRows.map((row) => row.razorpayRefundId));
  for (const r of refunds) {
    if (r.status === 'failed') {
      candidates.push({
        dedupeKey: `refund_failed_at_razorpay:${r.id}`,
        kind: 'refund_failed_at_razorpay',
        razorpayPaymentId: r.payment_id,
        amount: rupees(r.amount),
        detail: `Razorpay refund ${r.id} of ₹${rupees(r.amount)} on payment ${r.payment_id} is reported as failed.`,
      });
      continue;
    }
    const entity = orderByRef.get(r.payment_id) ?? bookingByRef.get(r.payment_id);
    const extra = extraByPayment.get(r.payment_id);
    if (entity) {
      if (!inLedger.has(r.id) && entity.refundId !== r.id && entity.paymentStatus !== 'refunded') {
        const isOrder = 'orderNumber' in entity;
        candidates.push({
          dedupeKey: `refund_not_recorded:${r.id}`,
          kind: 'refund_not_recorded',
          entityType: isOrder ? 'order' : 'booking',
          entityId: entity.id,
          razorpayPaymentId: r.payment_id,
          amount: rupees(r.amount),
          detail: `Razorpay refunded ₹${rupees(r.amount)} (${r.id}) on ${isOrder ? 'order' : 'booking'} ${'orderNumber' in entity ? entity.orderNumber : entity.bookingNumber}, but it is still "${entity.paymentStatus}" here.`,
        });
      }
    } else if (!extra) {
      candidates.push({
        dedupeKey: `refund_unmatched:${r.id}`,
        kind: 'refund_unmatched',
        razorpayPaymentId: r.payment_id,
        amount: rupees(r.amount),
        detail: `Razorpay refund ${r.id} of ₹${rupees(r.amount)} is for payment ${r.payment_id}, which matches no order, booking or extra payment.`,
      });
    }
  }

  return { candidates, paymentsChecked: payments.length, refundsChecked: refunds.length };
}

async function saveIssues(candidates: Candidate[], now: Date): Promise<{ openIssues: number; newIssues: number }> {
  let newIssues = 0;
  for (const c of candidates) {
    const existing = await prisma.paymentIssue.findUnique({ where: { dedupeKey: c.dedupeKey } });
    const data = {
      kind: c.kind,
      entityType: c.entityType ?? null,
      entityId: c.entityId ?? null,
      razorpayPaymentId: c.razorpayPaymentId ?? null,
      amount: c.amount ?? null,
      detail: c.detail,
      lastSeenAt: now,
      resolvedAt: null,
    };
    if (!existing) {
      await prisma.paymentIssue.create({ data: { ...data, dedupeKey: c.dedupeKey, firstSeenAt: now } });
      newIssues += 1;
    } else {
      if (existing.resolvedAt) newIssues += 1; // came back
      await prisma.paymentIssue.update({ where: { id: existing.id }, data });
    }
  }
  // Anything open that was not found this time has been fixed.
  await prisma.paymentIssue.updateMany({
    where: { resolvedAt: null, dedupeKey: { notIn: candidates.map((c) => c.dedupeKey) } },
    data: { resolvedAt: now },
  });
  const openIssues = await prisma.paymentIssue.count({ where: { resolvedAt: null } });
  return { openIssues, newIssues };
}

function buildEmail(open: { kind: string; detail: string }[], runFailed?: string) {
  if (runFailed) {
    return {
      subject: `[${env.appName}] Payment reconciliation could not run`,
      text: `The daily payment check failed, so payments were NOT verified today.\n\nReason: ${runFailed}\n\nSee docs/RUNBOOK.md, section 5, and check Sentry (tag area:reconciliation).`,
    };
  }
  const byKind = new Map<string, number>();
  for (const i of open) byKind.set(i.kind, (byKind.get(i.kind) ?? 0) + 1);
  const summary = [...byKind.entries()].map(([k, n]) => `- ${ISSUE_LABELS[k as IssueKind] ?? k}: ${n}`).join('\n');
  const lines = open.slice(0, 25).map((i) => `* ${i.detail}`).join('\n');
  return {
    subject: `[${env.appName}] ${open.length} payment issue${open.length === 1 ? '' : 's'} need attention`,
    text: `The daily payment check found ${open.length} open issue${open.length === 1 ? '' : 's'}:\n\n${summary}\n\n${lines}${open.length > 25 ? `\n...and ${open.length - 25} more` : ''}\n\nOpen the admin site, "Payment issues", for the full list. What to do: docs/RUNBOOK.md section 5.`,
  };
}

async function notifyOwner(content: { subject: string; text: string }): Promise<boolean> {
  if (!env.ownerEmail) {
    logger.warn('[reconciliation] OWNER_EMAIL is not set; not sending the daily payment summary');
    return false;
  }
  try {
    const result = await sendEmail({ to: env.ownerEmail, ...content });
    return result.sent;
  } catch (error) {
    reportError(error, { area: 'email', extra: { purpose: 'reconciliation summary' } });
    return false;
  }
}

/**
 * Compares the last 72 hours at Razorpay with orders and bookings, records every mismatch in `payment_issues`
 * (fixing something resolves its issue automatically) and, for the daily scheduled run only, emails the owner
 * when something is open. Manual runs from the admin never send email.
 */
export async function runReconciliation(options: { trigger: 'scheduled' | 'manual'; now?: Date }): Promise<ReconciliationOutcome> {
  const now = options.now ?? new Date();
  const from = new Date(now.getTime() - RECONCILIATION_WINDOW_HOURS * 3600_000);

  const running = await prisma.reconciliationRun.findFirst({
    where: { finishedAt: null, startedAt: { gt: new Date(now.getTime() - RUN_LOCK_MINUTES * 60_000) } },
  });
  if (running) throw AppError.conflict('A reconciliation run is already in progress');

  const run = await prisma.reconciliationRun.create({
    data: { trigger: options.trigger, windowFrom: from, windowTo: now, startedAt: now },
  });

  try {
    const { candidates, paymentsChecked, refundsChecked } = await findPaymentMismatches(now);
    const { openIssues, newIssues } = await saveIssues(candidates, now);

    let emailSent = false;
    if (options.trigger === 'scheduled' && openIssues > 0) {
      const open = await prisma.paymentIssue.findMany({ where: { resolvedAt: null }, orderBy: { firstSeenAt: 'asc' } });
      emailSent = await notifyOwner(buildEmail(open));
    }

    await prisma.reconciliationRun.update({
      where: { id: run.id },
      data: { finishedAt: new Date(), paymentsChecked, refundsChecked, openIssues, newIssues, emailSent },
    });
    logger.info('[reconciliation] finished', { trigger: options.trigger, paymentsChecked, refundsChecked, openIssues, newIssues, emailSent });
    return { runId: run.id, paymentsChecked, refundsChecked, openIssues, newIssues, emailSent };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.reconciliationRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), error: message.slice(0, 500) } });
    reportError(error, { area: 'reconciliation', extra: { trigger: options.trigger } });
    // A check that silently stops running is worse than a noisy one: tell the owner.
    if (options.trigger === 'scheduled') await notifyOwner(buildEmail([], message));
    throw error;
  }
}

const DAY_MS = 24 * 3600_000;
/** Next occurrence of the given UTC time of day (default 02:30 UTC = 08:00 IST). */
export function msUntilNextRun(now: Date, hourUtc = 2, minuteUtc = 30): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, minuteUtc));
  if (next.getTime() <= now.getTime()) next.setTime(next.getTime() + DAY_MS);
  return next.getTime() - now.getTime();
}

/** Starts the daily job; returns a function that stops it (used by graceful shutdown). */
export function startReconciliationJob(): () => void {
  let interval: NodeJS.Timeout | undefined;
  const run = () => {
    runReconciliation({ trigger: 'scheduled' }).catch((error) => {
      // Already reported to Sentry and emailed inside runReconciliation; a lock conflict is not an error.
      if (!(error instanceof AppError)) logger.error('[reconciliation] scheduled run failed', { message: String(error) });
    });
  };
  const first = setTimeout(() => {
    run();
    interval = setInterval(run, DAY_MS);
    interval.unref();
  }, msUntilNextRun(new Date()));
  first.unref();
  return () => {
    clearTimeout(first);
    if (interval) clearInterval(interval);
  };
}

