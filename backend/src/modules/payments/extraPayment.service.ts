import { prisma } from '../../config/prisma';
import { logger } from '../../utils/logger';
import { createRazorpayRefund, formatRazorpayError } from './razorpay.service';

export type CapturedPaymentLike = {
  id: string;
  amount: number | string;
  currency: string;
};

type PaidEntity = {
  id: string;
  paymentStatus: string;
  paymentRef: string | null;
  totalAmount: { toString(): string };
};

/** True when `payment` is a different, matching-amount payment for an already paid (or refunded) entity. */
export function isExtraPayment(entity: PaidEntity, payment: CapturedPaymentLike): boolean {
  if (entity.paymentStatus !== 'paid' && entity.paymentStatus !== 'refunded') return false;
  if (!entity.paymentRef || entity.paymentRef === payment.id) return false;
  return (
    payment.currency === 'INR' &&
    Number(payment.amount) === Math.round(Number(entity.totalAmount.toString()) * 100)
  );
}

/**
 * Refunds a second captured payment in full and records it (extra_payment_refunds, unique per
 * Razorpay payment id). The order/booking row is never modified, so the original payment stays as is.
 * Idempotent: a refunded payment is skipped; a failed one is retried on the next call.
 */
export async function refundExtraPayment(
  target: { kind: 'order' | 'booking'; id: string; number: string },
  payment: CapturedPaymentLike
): Promise<void> {
  const existing = await prisma.extraPaymentRefund.findUnique({ where: { paymentId: payment.id } });
  if (existing?.refundId) return;

  const amountInr = Number(payment.amount) / 100;
  if (!existing) {
    try {
      await prisma.extraPaymentRefund.create({
        data: {
          paymentId: payment.id,
          amount: amountInr,
          ...(target.kind === 'order' ? { orderId: target.id } : { bookingId: target.id }),
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return; // a concurrent delivery owns it
      throw error;
    }
  }

  logger.warn(
    `[payments] duplicate payment ${payment.id} for ${target.kind} ${target.number}; refunding ${amountInr} INR`
  );

  try {
    const refund = await createRazorpayRefund(payment.id, amountInr, {
      receipt: `dup-${target.number}`,
      notes: { [`${target.kind}Id`]: target.id, reason: 'duplicate payment' },
    });
    await prisma.extraPaymentRefund.update({
      where: { paymentId: payment.id },
      data: { refundId: refund.id, refundedAt: new Date(), error: null },
    });
  } catch (error) {
    const message = formatRazorpayError(error);
    logger.error(`[payments] refund of duplicate payment ${payment.id} failed: ${message}`);
    await prisma.extraPaymentRefund.update({ where: { paymentId: payment.id }, data: { error: message } });
  }
}
