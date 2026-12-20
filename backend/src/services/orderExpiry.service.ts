import { reportError } from '../observability/sentry';
import { UNPAID_ORDER_EXPIRY_MINUTES } from '@ecomm/shared';
import { prisma } from '../config/prisma';
import { logger } from '../utils/logger';
import { cancelOrderAndRestore } from '../modules/orders/order.service';
import { markOrderPaidOnce } from '../modules/payments/payment.service';
import { findCapturedPayment } from '../modules/payments/payment.capture';
import { fetchRazorpayOrderPayments } from '../modules/payments/razorpay.service';
import { notifyBookingUpdate, notifyOrderUpdate, notifyPaymentSuccess } from './notification.service';

export { UNPAID_ORDER_EXPIRY_MINUTES };
export const PAYMENT_NOT_COMPLETED_REASON = 'Payment not completed';
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

export type ExpiryResult = { cancelled: number; paidInstead: number; skipped: number };

/**
 * Cancels online orders that are still unpaid after UNPAID_ORDER_EXPIRY_MINUTES, restoring stock and
 * the coupon use. Before cancelling, Razorpay is asked whether the customer actually paid: a captured
 * payment marks the order paid instead. If Razorpay cannot be reached the order is left alone and
 * retried on the next run (we never cancel on uncertainty).
 */
export async function expireUnpaidOrders(now: Date = new Date()): Promise<ExpiryResult> {
  const cutoff = new Date(now.getTime() - UNPAID_ORDER_EXPIRY_MINUTES * 60 * 1000);
  const stale = await prisma.order.findMany({
    where: {
      status: 'pending',
      paymentMethod: 'online',
      paymentStatus: { in: ['pending', 'failed'] },
      createdAt: { lt: cutoff },
    },
    include: { user: { select: { id: true, email: true } } },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });

  const result: ExpiryResult = { cancelled: 0, paidInstead: 0, skipped: 0 };

  for (const order of stale) {
    try {
      if (order.paymentTxnId) {
        const payments = await fetchRazorpayOrderPayments(order.paymentTxnId);
        const captured = await findCapturedPayment(
          payments.items ?? [],
          Math.round(Number(order.totalAmount.toString()) * 100)
        );
        if (captured) {
          const paid = await markOrderPaidOnce(order.id, order.paymentTxnId, captured.id);
          if (paid?.changed) {
            void notifyPaymentSuccess(
              order.user.id,
              'Payment received',
              `Payment for order ${order.orderNumber} was successful.`,
              'order',
              order.id
            );
          }
          result.paidInstead += 1;
          continue;
        }
      }

      const cancelled = await prisma.$transaction((tx) =>
        cancelOrderAndRestore(tx, order.id, {
          cancelReason: PAYMENT_NOT_COMPLETED_REASON,
          onlyIfUnpaid: true,
          by: { actor: 'system' },
          eventType: 'expired',
        })
      );
      if (!cancelled) {
        result.skipped += 1; // paid or cancelled by someone else in the meantime
        continue;
      }

      result.cancelled += 1;
      void notifyOrderUpdate(
        order.user.id,
        order.user.email,
        order.orderNumber,
        `Order ${order.orderNumber} cancelled`,
        `Your order ${order.orderNumber} was cancelled because payment was not completed within ${UNPAID_ORDER_EXPIRY_MINUTES} minutes.`,
        order.id
      );
    } catch (error) {
      result.skipped += 1;
      logger.error(
        `[order-expiry] could not process order ${order.orderNumber}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  return result;
}

export const BOOKING_UNPAID_REASON = 'Payment not completed';

/**
 * Cancels online bookings still unpaid after UNPAID_ORDER_EXPIRY_MINUTES so their slot is released.
 * Nothing else to restore. A captured Razorpay payment (or an unreachable Razorpay) leaves the booking alone.
 */
export async function expireUnpaidBookings(now: Date = new Date()): Promise<ExpiryResult> {
  const cutoff = new Date(now.getTime() - UNPAID_ORDER_EXPIRY_MINUTES * 60 * 1000);
  const stale = await prisma.booking.findMany({
    where: {
      status: 'pending',
      paymentMethod: 'online',
      paymentStatus: { in: ['pending', 'failed'] },
      createdAt: { lt: cutoff },
    },
    include: { user: { select: { id: true, email: true } } },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });

  const result: ExpiryResult = { cancelled: 0, paidInstead: 0, skipped: 0 };
  for (const booking of stale) {
    try {
      if (booking.paymentTxnId) {
        const payments = await fetchRazorpayOrderPayments(booking.paymentTxnId);
        const captured = await findCapturedPayment(
          payments.items ?? [],
          Math.round(Number(booking.totalAmount.toString()) * 100)
        );
        if (captured) {
          result.paidInstead += 1; // payment sync / reconciliation confirms it; never cancel a paid booking
          continue;
        }
      }
      const { count } = await prisma.booking.updateMany({
        where: { id: booking.id, status: 'pending', paymentStatus: { in: ['pending', 'failed'] } },
        data: { status: 'cancelled', cancelReason: BOOKING_UNPAID_REASON },
      });
      if (count !== 1) {
        result.skipped += 1;
        continue;
      }
      result.cancelled += 1;
      void notifyBookingUpdate(
        booking.user.id,
        booking.user.email,
        booking.bookingNumber,
        `Booking ${booking.bookingNumber} cancelled`,
        `Your booking ${booking.bookingNumber} was cancelled because payment was not completed within ${UNPAID_ORDER_EXPIRY_MINUTES} minutes.`,
        booking.id
      );
    } catch (error) {
      result.skipped += 1;
      logger.error(
        `[booking-expiry] could not process booking ${booking.bookingNumber}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return result;
}

let running = false;

/** Starts the background job (every 5 minutes). Overlapping runs are skipped. */
export function startOrderExpiryJob(): NodeJS.Timeout {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const bookingResult = await expireUnpaidBookings();
      if (bookingResult.cancelled) logger.info(`[booking-expiry] cancelled ${bookingResult.cancelled}`);
      const result = await expireUnpaidOrders();
      if (result.cancelled || result.paidInstead) {
        logger.info(`[order-expiry] cancelled ${result.cancelled}, paid-instead ${result.paidInstead}, skipped ${result.skipped}`);
      }
    } catch (error) {
      reportError(error, { area: 'expiry' });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), CHECK_INTERVAL_MS);
  timer.unref();
  void tick();
  return timer;
}
