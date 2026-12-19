import { reportError } from '../../observability/sentry';
import { prisma } from '../../config/prisma';
import { logger } from '../../utils/logger';
import { notifyPaymentSuccess } from '../../services/notification.service';
import {
  markBookingPaidOnce,
  markOrderPaidOnce,
  markOrderPaymentFailed,
} from './payment.service';
import { refundPayment } from './razorpay.service';
import { isExtraPayment, refundExtraPayment } from './extraPayment.service';
import { recordOrderEvent, SYSTEM_ACTOR } from '../orders/orderEvents';

type WebhookPayment = {
  id: string;
  order_id?: string | null;
  amount: number | string;
  currency: string;
  notes?: Record<string, unknown> | unknown[] | null;
};

type WebhookRefund = {
  id: string;
  payment_id: string;
  amount: number | string;
  status?: string;
  error_description?: string | null;
};

export type RazorpayWebhookEvent = {
  event: string;
  payload?: {
    payment?: { entity?: WebhookPayment };
    refund?: { entity?: WebhookRefund };
  };
};

function noteOf(payment: WebhookPayment, key: 'orderId' | 'bookingId'): string | undefined {
  const notes = payment.notes;
  if (notes && !Array.isArray(notes) && typeof notes[key] === 'string') {
    return notes[key] as string;
  }
  return undefined;
}

/** Finds the order or booking a Razorpay payment belongs to (by Razorpay order id, then by notes). */
async function findEntityForPayment(payment: WebhookPayment) {
  const rzpOrderId = payment.order_id ?? undefined;

  const orderId = noteOf(payment, 'orderId');
  const order = await prisma.order.findFirst({
    where: {
      OR: [
        ...(rzpOrderId ? [{ paymentTxnId: rzpOrderId }] : []),
        ...(orderId ? [{ id: orderId }] : []),
      ],
    },
  });
  if (order) return { kind: 'order' as const, order };

  const bookingId = noteOf(payment, 'bookingId');
  const booking = await prisma.booking.findFirst({
    where: {
      OR: [
        ...(rzpOrderId ? [{ paymentTxnId: rzpOrderId }] : []),
        ...(bookingId ? [{ id: bookingId }] : []),
      ],
    },
  });
  if (booking) return { kind: 'booking' as const, booking };

  return null;
}

async function onPaymentCaptured(payment: WebhookPayment) {
  const found = await findEntityForPayment(payment);
  if (!found) {
    logger.warn(`[webhook] payment.captured ${payment.id}: no matching order/booking`);
    return;
  }

  const entity = found.kind === 'order' ? found.order : found.booking;
  const expectedPaise = Math.round(Number(entity.totalAmount.toString()) * 100);
  if (Number(payment.amount) !== expectedPaise || payment.currency !== 'INR') {
    logger.error(
      `[webhook] payment.captured ${payment.id}: amount/currency mismatch for ${found.kind} ${entity.id} (got ${payment.amount} ${payment.currency}, expected ${expectedPaise} INR)`
    );
    return;
  }

  const txnId = payment.order_id ?? entity.paymentTxnId ?? payment.id;

  if (found.kind === 'order') {
    const result = await markOrderPaidOnce(found.order.id, txnId, payment.id);
    if (!result) return;
    if (!result.changed) {
      // Already paid by a different payment: refund this extra one, leave the order untouched.
      if (isExtraPayment(result.order, payment)) {
        await refundExtraPayment({ kind: 'order', id: result.order.id, number: result.order.orderNumber }, payment);
      }
      return;
    }

    if (result.order.status === 'cancelled') {
      // The order was cancelled (e.g. expired) before this payment landed: give the money back.
      await refundPayment(
        {
          id: result.order.id,
          kind: 'order',
          number: result.order.orderNumber,
          paymentRef: payment.id,
          refundId: result.order.refundId,
        },
        Number(result.order.totalAmount.toString())
      );
      return;
    }

    void notifyPaymentSuccess(
      result.order.userId,
      'Payment received',
      `Payment for order ${result.order.orderNumber} was successful.`,
      'order',
      result.order.id
    );
    return;
  }

  const result = await markBookingPaidOnce(found.booking.id, txnId, payment.id);
  if (!result) return;
  if (!result.changed) {
    if (isExtraPayment(result.booking, payment)) {
      await refundExtraPayment(
        { kind: 'booking', id: result.booking.id, number: result.booking.bookingNumber },
        payment
      );
    }
    return;
  }

  if (result.booking.status === 'cancelled') {
    await refundPayment(
      {
        id: result.booking.id,
        kind: 'booking',
        number: result.booking.bookingNumber,
        paymentRef: payment.id,
        refundId: result.booking.refundId,
      },
      Number(result.booking.totalAmount.toString())
    );
    return;
  }

  void notifyPaymentSuccess(
    result.booking.userId,
    'Booking payment received',
    `Payment for booking ${result.booking.bookingNumber} was successful.`,
    'booking',
    result.booking.id
  );
}

async function onPaymentFailed(payment: WebhookPayment) {
  const found = await findEntityForPayment(payment);
  if (!found) return;

  const txnId = payment.order_id ?? payment.id;
  if (found.kind === 'order') {
    await markOrderPaymentFailed(found.order.id, txnId);
    return;
  }
  await prisma.booking.updateMany({
    where: { id: found.booking.id, paymentStatus: 'pending' },
    data: { paymentStatus: 'failed', paymentTxnId: txnId },
  });
}

async function findByPaymentRef(paymentId: string) {
  const order = await prisma.order.findFirst({ where: { paymentRef: paymentId } });
  if (order) return { kind: 'order' as const, id: order.id };
  const booking = await prisma.booking.findFirst({ where: { paymentRef: paymentId } });
  if (booking) return { kind: 'booking' as const, id: booking.id };
  return null;
}

async function updateRefundFields(kind: 'order' | 'booking', id: string, data: Record<string, unknown>) {
  if (kind === 'order') {
    await prisma.order.update({ where: { id }, data });
  } else {
    await prisma.booking.update({ where: { id }, data });
  }
}

async function onRefundProcessed(refund: WebhookRefund) {
  const target = await findByPaymentRef(refund.payment_id);
  if (!target) {
    logger.warn(`[webhook] refund.processed ${refund.id}: no matching order/booking`);
    return;
  }
  const current =
    target.kind === 'order'
      ? await prisma.order.findUniqueOrThrow({ where: { id: target.id } })
      : await prisma.booking.findUniqueOrThrow({ where: { id: target.id } });

  if (current.paymentStatus === 'refunded' && current.refundId) return; // already recorded: no-op

  const data = {
    paymentStatus: 'refunded' as const,
    refundId: current.refundId ?? refund.id,
    refundedAt: current.refundedAt ?? new Date(),
    refundAmount: current.refundAmount ?? Number(refund.amount) / 100,
    refundError: null,
  };
  if (target.kind === 'order') {
    // Same rule as refundPayment: the status change and its history row commit together, once.
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({ where: { id: target.id, OR: [{ NOT: { paymentStatus: 'refunded' } }, { refundId: null }] }, data });
      if (count === 1) {
        await recordOrderEvent(tx, target.id, {
          ...SYSTEM_ACTOR,
          type: 'refunded',
          note: `Refund of ₹${Number(data.refundAmount.toString()).toFixed(2)} issued to the original payment method`,
        });
      }
    });
    return;
  }
  await updateRefundFields(target.kind, target.id, data);
}

async function onRefundFailed(refund: WebhookRefund) {
  const target = await findByPaymentRef(refund.payment_id);
  if (!target) {
    logger.warn(`[webhook] refund.failed ${refund.id}: no matching order/booking`);
    return;
  }
  const message = refund.error_description || `Razorpay reported refund ${refund.id} as failed`;
  reportError(new Error(message), { area: 'refund', extra: { source: 'webhook refund.failed', kind: target.kind, id: target.id } });
  // Back to "paid" so the admin can see the money was not returned and retry.
  await updateRefundFields(target.kind, target.id, {
    paymentStatus: 'paid',
    refundId: null,
    refundedAt: null,
    refundAmount: null,
    refundError: message,
  });
}

/** Applies one verified webhook event. Every handler is idempotent. */
export async function processRazorpayWebhook(event: RazorpayWebhookEvent) {
  const payment = event.payload?.payment?.entity;
  const refund = event.payload?.refund?.entity;

  switch (event.event) {
    case 'payment.captured':
      if (payment) await onPaymentCaptured(payment);
      break;
    case 'payment.failed':
      if (payment) await onPaymentFailed(payment);
      break;
    case 'refund.processed':
      if (refund) await onRefundProcessed(refund);
      break;
    case 'refund.failed':
      if (refund) await onRefundFailed(refund);
      break;
    default:
      break; // other events are acknowledged and ignored
  }
}
