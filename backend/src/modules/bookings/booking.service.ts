import type { Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import {
  BOOKING_AFTER_START_STATUSES,
  BOOKING_MAX_RESCHEDULES,
  canTransitionBookingStatus,
  dateOnlyToUtcDate,
  isDateOnlyString,
  toDateOnlyString,
} from '@ecomm/shared';
import { prisma } from '../../config/prisma';
import type {
  CancelBookingInput,
  CreateBookingInput,
  ListAdminBookingsQuery,
  UpdateBookingPaymentInput,
  UpdateBookingStatusInput,
} from './booking.validation';
import { serializeBooking } from './booking.serializer';
import { generateBookingNumber } from '../../utils/bookingNumber';
import { notifyBookingUpdate } from '../../services/notification.service';
import { refundPayment } from '../payments/razorpay.service';
import { BOOKING_FULL_REFUND_HOURS, appointmentStartsAt, hoursUntilAppointment } from './booking.time';
import { reserveSlotInTx } from './availability.service';
import { alertProvider } from './bookingAlerts.service';

type BookingRefundTarget = {
  id: string;
  bookingNumber: string;
  paymentRef: string | null;
  refundId: string | null;
  totalAmount: { toString(): string };
};

/** Full refund of a paid booking. Failure is recorded on the booking (refundError), never thrown. */
async function refundPaidBooking(booking: BookingRefundTarget) {
  return refundPayment(
    {
      id: booking.id,
      kind: 'booking',
      number: booking.bookingNumber,
      paymentRef: booking.paymentRef,
      refundId: booking.refundId,
    },
    Number(booking.totalAmount.toString())
  );
}

/**
 * Decides the refund from a FRESH read taken after the cancel step: the row read before cancelling
 * can be stale if a payment webhook marked the booking paid in between.
 */
async function refundIfPaidAfterCancel(bookingId: string) {
  const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  if (fresh.paymentStatus !== 'paid') {
    return { paid: false, refunded: false };
  }
  return { paid: true, refunded: await refundPaidBooking(fresh) };
}

function cancellationMessage(bookingNumber: string, paid: boolean, refunded: boolean) {
  if (!paid) return `Your booking ${bookingNumber} was cancelled.`;
  return refunded
    ? `Your booking ${bookingNumber} was cancelled and your payment is being refunded in full.`
    : `Your booking ${bookingNumber} was cancelled. We could not start your refund automatically; our team will process it shortly.`;
}

const bookingAdminInclude = {
  provider: true,
  package: true,
  user: {
    select: { id: true, name: true, email: true, phone: true },
  },
} as const;

const bookingInclude = {
  provider: true,
  package: true,
} as const;

export { bookingInclude };

export async function listBookings(userId: string) {
  const bookings = await prisma.booking.findMany({
    where: { userId },
    include: bookingInclude,
    orderBy: { createdAt: 'desc' },
  });

  return bookings.map((booking) => serializeBooking(booking));
}

export async function createBooking(userId: string, input: CreateBookingInput) {
  if (!isDateOnlyString(input.bookingDate)) {
    throw AppError.badRequest('Invalid booking date');
  }

  const bookingDate = dateOnlyToUtcDate(input.bookingDate);

  const pkg = await prisma.servicePackage.findFirst({
    where: {
      id: input.packageId,
      providerId: input.providerId,
      isActive: true,
    },
  });

  if (!pkg) {
    throw AppError.notFound('Service package not found');
  }

  const booking = await prisma.$transaction(async (tx) => {
    await reserveSlotInTx(tx, input.providerId, input.bookingDate, input.bookingTime);
    const created = await tx.booking.create({
      data: {
        userId,
        bookingNumber: generateBookingNumber(),
        providerId: input.providerId,
        packageId: input.packageId,
        bookingDate,
        bookingTime: input.bookingTime,
        startsAt: appointmentStartsAt(bookingDate, input.bookingTime),
        totalAmount: pkg.priceMin,
        contactPhone: input.contactPhone,
        alternatePhone: input.alternatePhone ?? null,
        notes: input.notes ?? null,
      },
      include: bookingInclude,
    });

    const user = await tx.user.findUnique({ where: { id: userId }, select: { phone: true } });
    if (user && !user.phone) {
      await tx.user.update({
        where: { id: userId },
        data: { phone: input.contactPhone },
      });
    }

    return created;
  });

  const customer = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (customer) {
    void notifyBookingUpdate(
      userId,
      customer.email,
      booking.bookingNumber,
      `Booking ${booking.bookingNumber} received`,
      `Your booking ${booking.bookingNumber} for ${input.bookingDate} at ${input.bookingTime} was received.`,
      booking.id
    );
  }

  return serializeBooking(booking);
}

export async function listAdminBookings(query: ListAdminBookingsQuery) {
  const { page, limit, status, search } = query;
  const where: Prisma.BookingWhereInput = {
    ...(status ? { status } : {}),
    ...(search
      ? { OR: [{ bookingNumber: { contains: search, mode: 'insensitive' } }, { user: { name: { contains: search, mode: 'insensitive' } } }] }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: bookingAdminInclude,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return {
    items: rows.map((row) => serializeBooking(row, { includeUser: true })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

/** Admin "Today's bookings": every active booking dated today in India time, in time order. */
export async function listTodayBookings() {
  const ist = new Date(Date.now() + (5 * 60 + 30) * 60_000);
  const today = toDateOnlyString({ year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1, day: ist.getUTCDate() });
  const rows = await prisma.booking.findMany({
    where: { bookingDate: dateOnlyToUtcDate(today), status: { not: 'cancelled' } },
    include: bookingAdminInclude,
    orderBy: [{ startsAt: 'asc' }, { bookingTime: 'asc' }],
  });
  return { date: today, items: rows.map((row) => serializeBooking(row, { includeUser: true })) };
}

export async function getAdminBookingById(bookingId: string) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: bookingAdminInclude,
  });

  if (!booking) {
    throw AppError.notFound('Booking not found');
  }

  return serializeBooking(booking, { includeUser: true });
}

export async function updateBookingStatus(bookingId: string, input: UpdateBookingStatusInput) {
  const existing = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!existing) {
    throw AppError.notFound('Booking not found');
  }

  if (!canTransitionBookingStatus(existing.status, input.status)) {
    throw AppError.badRequest(
      input.status === 'cancelled'
        ? `Booking is already ${existing.status} and cannot be cancelled`
        : `A ${existing.status} booking cannot be changed to ${input.status}`
    );
  }

  if (BOOKING_AFTER_START_STATUSES.includes(input.status)) {
    const startsAt = existing.startsAt ?? appointmentStartsAt(existing.bookingDate, existing.bookingTime);
    if (startsAt.getTime() > Date.now()) {
      throw AppError.badRequest(`A booking can only be marked ${input.status.replace('_', ' ')} after its start time`);
    }
  }

  if (input.status !== 'cancelled') {
    const { count: moved } = await prisma.booking.updateMany({
      where: { id: bookingId, status: existing.status },
      data: { status: input.status },
    });
    if (moved !== 1) {
      throw AppError.conflict('This booking was just changed. Please refresh and try again.');
    }
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: bookingAdminInclude });
    const label = input.status.replace('_', ' ');
    void notifyBookingUpdate(
      existing.user.id,
      existing.user.email,
      existing.bookingNumber,
      `Booking ${existing.bookingNumber} ${label}`,
      `Your booking ${existing.bookingNumber} is now ${label}.`,
      existing.id
    );
    if (input.status === 'confirmed') void alertProvider(bookingId, 'new');
    return serializeBooking(booking, { includeUser: true });
  }

  // Admin cancel: exactly once, always a full refund of a paid booking, whatever the notice.
  const { count } = await prisma.booking.updateMany({
    where: { id: bookingId, status: { in: ['pending', 'confirmed'] } },
    data: { status: 'cancelled', cancelReason: 'Cancelled by admin' },
  });
  if (count !== 1) {
    throw AppError.badRequest(`Booking is already ${existing.status} and cannot be cancelled`);
  }

  const { paid, refunded } = await refundIfPaidAfterCancel(bookingId);

  void notifyBookingUpdate(
    existing.user.id,
    existing.user.email,
    existing.bookingNumber,
    `Booking ${existing.bookingNumber} cancelled`,
    cancellationMessage(existing.bookingNumber, paid, refunded),
    existing.id
  );
  void alertProvider(bookingId, 'cancelled', 'Cancelled by admin');

  const booking = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: bookingAdminInclude,
  });
  return serializeBooking(booking, { includeUser: true });
}

/** Admin action: re-run a refund that failed when the booking was cancelled (`refundError` is set). */
export async function retryBookingRefund(bookingId: string) {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!booking) {
    throw AppError.notFound('Booking not found');
  }
  if (booking.status !== 'cancelled' || booking.paymentStatus !== 'paid' || booking.refundId || !booking.refundError) {
    throw AppError.badRequest('This booking has no failed refund to retry');
  }

  await refundPaidBooking(booking);

  const fresh = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: bookingAdminInclude,
  });
  return serializeBooking(fresh, { includeUser: true });
}

export async function updateBookingPayment(bookingId: string, input: UpdateBookingPaymentInput) {
  const existing = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!existing) {
    throw AppError.notFound('Booking not found');
  }

  const booking = await prisma.booking.update({
    where: { id: bookingId },
    data: {
      paymentStatus: input.paymentStatus,
      ...(input.totalAmount !== undefined ? { totalAmount: input.totalAmount } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.paymentStatus === 'paid'
        ? { paidAt: existing.paidAt ?? new Date() }
        : input.paymentStatus === 'pending'
          ? { paidAt: null, paymentRef: null }
          : {}),
      ...(input.paymentStatus === 'paid' && existing.status === 'pending'
        ? { status: 'confirmed' }
        : {}),
    },
    include: bookingAdminInclude,
  });

  if (input.paymentStatus === 'paid' && existing.status === 'pending') void alertProvider(bookingId, 'new');
  return serializeBooking(booking, { includeUser: true });
}

export async function getBookingById(userId: string, bookingId: string) {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, userId },
    include: bookingInclude,
  });

  if (!booking) {
    throw AppError.notFound('Booking not found');
  }

  return serializeBooking(booking);
}

const USER_CANCELLABLE_BOOKING_STATUSES = new Set(['pending', 'confirmed']);

export async function cancelBookingByUser(
  userId: string,
  bookingId: string,
  input: CancelBookingInput
) {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, userId },
    include: { user: { select: { email: true } } },
  });

  if (!booking) {
    throw AppError.notFound('Booking not found');
  }

  if (!USER_CANCELLABLE_BOOKING_STATUSES.has(booking.status)) {
    throw AppError.badRequest('This booking can no longer be cancelled');
  }

  if (hoursUntilAppointment(booking.bookingDate, booking.bookingTime) < BOOKING_FULL_REFUND_HOURS) {
    throw AppError.badRequest(
      `Bookings can only be cancelled in the app at least ${BOOKING_FULL_REFUND_HOURS} hours before the appointment. Please contact support.`
    );
  }

  const { count } = await prisma.booking.updateMany({
    where: { id: bookingId, userId, status: { in: ['pending', 'confirmed'] } },
    data: { status: 'cancelled', cancelReason: input.reason },
  });
  if (count !== 1) {
    throw AppError.badRequest('This booking can no longer be cancelled');
  }

  const { paid, refunded } = await refundIfPaidAfterCancel(bookingId);

  void notifyBookingUpdate(
    userId,
    booking.user.email,
    booking.bookingNumber,
    `Booking ${booking.bookingNumber} cancelled`,
    cancellationMessage(booking.bookingNumber, paid, refunded),
    booking.id
  );
  void alertProvider(bookingId, 'cancelled', `Reason: ${input.reason}`);

  const updated = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: bookingInclude,
  });
  return serializeBooking(updated);
}

export async function rescheduleBookingByUser(
  userId: string,
  bookingId: string,
  input: { bookingDate: string; bookingTime: string }
) {
  if (!isDateOnlyString(input.bookingDate)) {
    throw AppError.badRequest('Invalid booking date');
  }

  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, userId },
    include: { user: { select: { email: true } } },
  });

  if (!booking) {
    throw AppError.notFound('Booking not found');
  }

  if (!USER_CANCELLABLE_BOOKING_STATUSES.has(booking.status)) {
    throw AppError.badRequest('This booking can no longer be rescheduled');
  }

  // Same rule as user cancel, checked against the ORIGINAL slot: otherwise a user inside the window
  // could move the appointment later and then cancel for a full refund.
  if (hoursUntilAppointment(booking.bookingDate, booking.bookingTime) < BOOKING_FULL_REFUND_HOURS) {
    throw AppError.badRequest(
      `Appointments within ${BOOKING_FULL_REFUND_HOURS} hours can't be rescheduled. Please contact support.`
    );
  }

  if (booking.rescheduleCount >= BOOKING_MAX_RESCHEDULES) {
    throw AppError.badRequest(`A booking can be rescheduled at most ${BOOKING_MAX_RESCHEDULES} times`);
  }

  const bookingDate = dateOnlyToUtcDate(input.bookingDate);
  const previous = `${toDateOnlyString({
    year: booking.bookingDate.getUTCFullYear(),
    month: booking.bookingDate.getUTCMonth() + 1,
    day: booking.bookingDate.getUTCDate(),
  })} at ${booking.bookingTime}`;

  const updated = await prisma.$transaction(async (tx) => {
    await reserveSlotInTx(tx, booking.providerId, input.bookingDate, input.bookingTime, bookingId);
    // Conditional update: the count check and the increment are one statement, so parallel requests cannot exceed the limit.
    const { count } = await tx.booking.updateMany({
      where: { id: bookingId, status: { in: ['pending', 'confirmed'] }, rescheduleCount: { lt: BOOKING_MAX_RESCHEDULES } },
      data: {
        bookingDate,
        bookingTime: input.bookingTime,
        startsAt: appointmentStartsAt(bookingDate, input.bookingTime),
        rescheduleCount: { increment: 1 },
        reminder24SentAt: null,
        reminder2SentAt: null,
      },
    });
    if (count !== 1) throw AppError.badRequest('This booking can no longer be rescheduled');
    return tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: bookingInclude });
  });

  void notifyBookingUpdate(
    userId,
    booking.user.email,
    booking.bookingNumber,
    `Booking ${booking.bookingNumber} rescheduled`,
    `Your booking was rescheduled to ${input.bookingDate} at ${input.bookingTime}.`,
    booking.id
  );
  void alertProvider(bookingId, 'rescheduled', `Previously: ${previous}`);

  return serializeBooking(updated);
}
