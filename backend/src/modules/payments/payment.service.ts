import { normalizeIndianMobile } from '@ecomm/shared';
import { AppError } from '../../errors/AppError';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { orderInclude, serializeOrder } from '../orders/order.serializer';
import { recordOrderEvent, SYSTEM_ACTOR } from '../orders/orderEvents';
import { bookingInclude } from '../bookings/booking.service';
import { serializeBooking } from '../bookings/booking.serializer';
import { notifyPaymentSuccess } from '../../services/notification.service';
import {
  createRazorpayOrder,
  fetchRazorpayOrderPayments,
  fetchRazorpayPayment,
  formatRazorpayError,
  verifyRazorpaySignature,
} from './razorpay.service';
import { ensurePaymentCaptured, findCapturedPayment } from './payment.capture';
import { isExtraPayment, refundExtraPayment } from './extraPayment.service';
import { logger } from '../../utils/logger';
import { alertProvider } from '../bookings/bookingAlerts.service';
import { emailInvoice } from '../invoices/invoice.email';
import { safeIssueInvoice } from '../invoices/invoice.service';
import type { VerifyPaymentInput } from './payment.validation';

async function loadPayableOrder(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: {
      user: { select: { name: true, email: true, phone: true } },
    },
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  if (order.status === 'cancelled' || order.status === 'delivered') {
    throw AppError.badRequest('This order cannot be paid');
  }

  if (order.paymentStatus === 'paid') {
    throw AppError.badRequest('This order is already paid');
  }

  return order;
}

function toAmountPaise(amount: string | number | { toString(): string }): number {
  return Math.round(Number(amount.toString()) * 100);
}

export async function initiateOrderPayment(userId: string, orderId: string) {
  const order = await loadPayableOrder(userId, orderId);
  const phone = normalizeIndianMobile(order.contactPhone ?? order.user.phone ?? '');
  const firstName = order.user.name.trim().split(/\s+/)[0] || 'Customer';

  try {
    const razorpayOrder = await createRazorpayOrder({
      amountPaise: toAmountPaise(order.totalAmount),
      receipt: order.orderNumber,
      notes: { orderId: order.id },
    });

    await prisma.order.update({
      where: { id: order.id },
      data: {
        paymentTxnId: razorpayOrder.id,
        paymentStatus: 'pending',
      },
    });

    const publicBase = env.appPublicUrl.replace(/\/$/, '');

    return {
      gateway: 'razorpay' as const,
      entityType: 'order' as const,
      entityId: order.id,
      keyId: env.razorpay.keyId,
      razorpayOrderId: razorpayOrder.id,
      amount: Number(razorpayOrder.amount),
      currency: 'INR' as const,
      name: env.razorpay.merchantName,
      description: `Order ${order.orderNumber}`,
      callbackUrl: `${publicBase}/api/payments/razorpay/callback?orderId=${encodeURIComponent(order.id)}`,
      prefill: {
        name: order.user.name,
        email: order.user.email,
        contact: phone,
      },
    };
  } catch (error) {
    throw AppError.badRequest(formatRazorpayError(error));
  }
}

/**
 * Marks an order paid exactly once. Only a pending/failed payment can become paid, so a duplicate
 * or late event can never flip a paid or refunded order. `changed` is true only for the call that
 * actually made the transition (used to send a single notification).
 */
export async function markOrderPaidOnce(orderId: string, txnId: string, paymentRef: string | null) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) {
    return null;
  }

  // Paying and the pending -> confirmed move are separate guarded updates, each with its history row, in one
  // transaction. The status move only happens if the order is STILL pending (never un-cancels an order).
  const changed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.order.updateMany({
      where: { id: orderId, paymentStatus: { in: ['pending', 'failed'] } },
      data: { paymentStatus: 'paid', paymentTxnId: txnId, paymentRef, paidAt: new Date() },
    });
    if (count !== 1) return false;
    await recordOrderEvent(tx, orderId, { ...SYSTEM_ACTOR, type: 'paid' });
    const moved = await tx.order.updateMany({ where: { id: orderId, status: 'pending' }, data: { status: 'confirmed' } });
    if (moved.count === 1) {
      await recordOrderEvent(tx, orderId, { ...SYSTEM_ACTOR, type: 'status_changed', fromStatus: 'pending', toStatus: 'confirmed' });
    }
    return true;
  });

  const fresh = await prisma.order.findUnique({
    where: { id: orderId },
    include: { ...orderInclude, user: { select: { id: true, email: true } } },
  });
  if (changed && fresh) {
    // Invoice or receipt for the paid order; a problem here is logged and retried on the next download, never fails the payment.
    const invoice = await safeIssueInvoice(orderId);
    if (invoice) void emailInvoice(invoice, fresh.user.email, fresh.orderNumber);
  }
  return fresh ? { order: fresh, changed } : null;
}

export async function markOrderPaid(orderId: string, txnId: string, paymentRef: string | null) {
  return (await markOrderPaidOnce(orderId, txnId, paymentRef))?.order ?? null;
}

export async function markOrderPaymentFailed(orderId: string, txnId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
    return null;
  }

  return prisma.order.update({
    where: { id: orderId },
    data: {
      paymentStatus: 'failed',
      paymentTxnId: txnId,
    },
    include: orderInclude,
  });
}

export async function verifyOrderPayment(userId: string, input: VerifyPaymentInput) {
  const orderId = input.orderId;
  if (!orderId) {
    throw AppError.badRequest('orderId is required');
  }

  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  // Already paid (or paid and refunded): the original payment is never touched. A DIFFERENT valid
  // payment for the same order is validated below and then refunded as an extra payment.
  const settled = order.paymentStatus === 'paid' || order.paymentStatus === 'refunded';
  if (settled && order.paymentRef === input.razorpayPaymentId) {
    return serializeOrder(order);
  }

  if (!settled && (order.status === 'cancelled' || order.status === 'delivered')) {
    throw AppError.badRequest('This order cannot be paid');
  }

  const signatureValid = verifyRazorpaySignature(
    input.razorpayOrderId,
    input.razorpayPaymentId,
    input.razorpaySignature
  );

  if (!signatureValid) {
    await markOrderPaymentFailed(orderId, input.razorpayOrderId);
    throw AppError.badRequest('Invalid payment signature');
  }

  const payment = await fetchRazorpayPayment(input.razorpayPaymentId);
  const expectedAmount = toAmountPaise(order.totalAmount);

  if (payment.order_id !== input.razorpayOrderId) {
    throw AppError.badRequest('Payment order mismatch');
  }

  if (Number(payment.amount) !== expectedAmount || payment.currency !== 'INR') {
    await markOrderPaymentFailed(orderId, input.razorpayOrderId);
    throw AppError.badRequest('Payment amount mismatch');
  }

  const capturedPayment = await ensurePaymentCaptured(payment);
  if (!capturedPayment) {
    await markOrderPaymentFailed(orderId, input.razorpayOrderId);
    throw AppError.badRequest('Payment was not completed');
  }

  if (settled) {
    if (isExtraPayment(order, capturedPayment)) {
      await refundExtraPayment({ kind: 'order', id: order.id, number: order.orderNumber }, capturedPayment);
    }
    return serializeOrder(order);
  }

  const updated = await markOrderPaid(
    orderId,
    input.razorpayOrderId,
    input.razorpayPaymentId
  );

  if (!updated) {
    throw AppError.notFound('Order not found');
  }

  return serializeOrder(updated);
}

export async function syncOrderPayment(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  if (order.paymentStatus === 'paid') {
    // Already paid: only look for extra captured payments to refund; never change the order.
    await refundExtraCapturedPayments({ kind: 'order', id: order.id, number: order.orderNumber }, order);
    return serializeOrder(order);
  }

  if (!order.paymentTxnId) {
    throw AppError.badRequest('No payment session found for this order');
  }

  const paymentsResponse = await fetchRazorpayOrderPayments(order.paymentTxnId);
  const expectedAmount = toAmountPaise(order.totalAmount);
  const captured = await findCapturedPayment(paymentsResponse.items ?? [], expectedAmount);

  if (!captured) {
    return serializeOrder(order);
  }

  const updated = await markOrderPaid(orderId, order.paymentTxnId, captured.id);
  if (!updated) {
    throw AppError.notFound('Order not found');
  }

  return serializeOrder(updated);
}

export async function handleRazorpayCallback(orderId: string, input: VerifyPaymentInput) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) {
    throw AppError.notFound('Order not found');
  }

  return verifyOrderPayment(order.userId, input);
}

export async function handleRazorpayBookingCallback(
  bookingId: string,
  input: Omit<VerifyPaymentInput, 'orderId' | 'bookingId'>
) {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!booking) {
    throw AppError.notFound('Booking not found');
  }

  return verifyBookingPayment(booking.userId, { bookingId, ...input });
}

export async function getOrderPaymentStatus(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });

  if (!order) {
    throw AppError.notFound('Order not found');
  }

  return serializeOrder(order);
}

/**
 * For an order/booking that is already paid: asks Razorpay for its payments and refunds every other
 * captured payment of the same amount. Best effort (a Razorpay outage must not break the response);
 * refunds are idempotent so repeating this is safe.
 */
async function refundExtraCapturedPayments(
  target: { kind: 'order' | 'booking'; id: string; number: string },
  entity: { paymentStatus: string; paymentRef: string | null; paymentTxnId: string | null; totalAmount: { toString(): string } }
) {
  if (!entity.paymentTxnId || !entity.paymentRef) return;
  try {
    const response = await fetchRazorpayOrderPayments(entity.paymentTxnId);
    for (const payment of response.items ?? []) {
      if (payment.status === 'captured' && isExtraPayment({ id: target.id, ...entity }, payment)) {
        await refundExtraPayment(target, payment);
      }
    }
  } catch (error) {
    logger.error(
      `[payments] could not check extra payments for ${target.kind} ${target.number}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function loadPayableBooking(userId: string, bookingId: string) {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, userId },
    include: {
      user: { select: { name: true, email: true, phone: true } },
      package: { select: { name: true } },
    },
  });

  if (!booking) {
    throw AppError.notFound('Booking not found');
  }

  if (booking.status === 'cancelled' || booking.status === 'completed') {
    throw AppError.badRequest('This booking cannot be paid');
  }

  if (booking.paymentStatus === 'paid') {
    throw AppError.badRequest('This booking is already paid');
  }

  return booking;
}

/** Same exactly-once rule as markOrderPaidOnce, for bookings. */
export async function markBookingPaidOnce(bookingId: string, txnId: string, paymentRef: string | null) {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!booking) return null;

  const { count } = await prisma.booking.updateMany({
    where: { id: bookingId, paymentStatus: { in: ['pending', 'failed'] } },
    data: {
      paymentStatus: 'paid',
      paymentTxnId: txnId,
      paymentRef,
      paidAt: new Date(),
      status: booking.status === 'pending' ? 'confirmed' : booking.status,
    },
  });

  const fresh = await prisma.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });
  if (count === 1) void alertProvider(bookingId, 'new');
  return fresh ? { booking: fresh, changed: count === 1 } : null;
}

export async function markBookingPaid(bookingId: string, txnId: string, paymentRef: string | null) {
  return (await markBookingPaidOnce(bookingId, txnId, paymentRef))?.booking ?? null;
}

export async function initiateBookingPayment(userId: string, bookingId: string) {
  const booking = await loadPayableBooking(userId, bookingId);
  const phone = normalizeIndianMobile(booking.contactPhone ?? booking.user.phone ?? '');

  try {
    const razorpayOrder = await createRazorpayOrder({
      amountPaise: toAmountPaise(booking.totalAmount),
      receipt: booking.bookingNumber,
      notes: { bookingId: booking.id },
    });

    await prisma.booking.update({
      where: { id: booking.id },
      data: { paymentTxnId: razorpayOrder.id, paymentStatus: 'pending' },
    });

    const publicBase = env.appPublicUrl.replace(/\/$/, '');

    return {
      gateway: 'razorpay' as const,
      entityType: 'booking' as const,
      entityId: booking.id,
      keyId: env.razorpay.keyId,
      razorpayOrderId: razorpayOrder.id,
      amount: Number(razorpayOrder.amount),
      currency: 'INR' as const,
      name: env.razorpay.merchantName,
      description: `Booking ${booking.bookingNumber}`,
      callbackUrl: `${publicBase}/api/payments/razorpay/callback?bookingId=${encodeURIComponent(booking.id)}`,
      prefill: {
        name: booking.user.name,
        email: booking.user.email,
        contact: phone,
      },
    };
  } catch (error) {
    throw AppError.badRequest(formatRazorpayError(error));
  }
}

export async function verifyBookingPayment(
  userId: string,
  input: {
    bookingId: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }
) {
  const booking = await prisma.booking.findFirst({
    where: { id: input.bookingId, userId },
    include: bookingInclude,
  });

  if (!booking) throw AppError.notFound('Booking not found');

  const settled = booking.paymentStatus === 'paid' || booking.paymentStatus === 'refunded';
  if (settled && booking.paymentRef === input.razorpayPaymentId) return serializeBooking(booking);

  const signatureValid = verifyRazorpaySignature(
    input.razorpayOrderId,
    input.razorpayPaymentId,
    input.razorpaySignature
  );

  if (!signatureValid) {
    throw AppError.badRequest('Invalid payment signature');
  }

  const payment = await fetchRazorpayPayment(input.razorpayPaymentId);
  if (Number(payment.amount) !== toAmountPaise(booking.totalAmount) || payment.currency !== 'INR') {
    throw AppError.badRequest('Payment was not completed');
  }
  const capturedPayment = await ensurePaymentCaptured(payment);
  if (!capturedPayment) {
    throw AppError.badRequest('Payment was not completed');
  }

  if (settled) {
    if (isExtraPayment(booking, capturedPayment)) {
      await refundExtraPayment(
        { kind: 'booking', id: booking.id, number: booking.bookingNumber },
        capturedPayment
      );
    }
    return serializeBooking(booking);
  }

  const updated = await markBookingPaid(input.bookingId, input.razorpayOrderId, input.razorpayPaymentId);
  if (!updated) throw AppError.notFound('Booking not found');

  void notifyPaymentSuccess(
    userId,
    'Booking payment received',
    `Payment for booking ${booking.bookingNumber} was successful.`,
    'booking',
    booking.id
  );

  return serializeBooking(updated);
}

export async function syncBookingPayment(userId: string, bookingId: string) {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, userId },
    include: bookingInclude,
  });

  if (!booking) throw AppError.notFound('Booking not found');
  if (booking.paymentStatus === 'paid') {
    await refundExtraCapturedPayments(
      { kind: 'booking', id: booking.id, number: booking.bookingNumber },
      booking
    );
    return serializeBooking(booking);
  }
  if (!booking.paymentTxnId) throw AppError.badRequest('No payment session found for this booking');

  const paymentsResponse = await fetchRazorpayOrderPayments(booking.paymentTxnId);
  const expectedAmount = toAmountPaise(booking.totalAmount);
  const captured = await findCapturedPayment(paymentsResponse.items ?? [], expectedAmount);

  if (!captured) return serializeBooking(booking);

  const updated = await markBookingPaid(bookingId, booking.paymentTxnId, captured.id);
  if (!updated) throw AppError.notFound('Booking not found');
  return serializeBooking(updated);
}
