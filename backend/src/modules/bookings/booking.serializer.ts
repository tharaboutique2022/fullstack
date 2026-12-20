import type { Booking, BookingProviderSummary, BookingPackageSummary } from '@ecomm/shared';
import { BOOKING_MAX_RESCHEDULES, toDateOnlyString } from '@ecomm/shared';
import { BOOKING_FULL_REFUND_HOURS, hoursUntilAppointment } from './booking.time';

type BookingRow = {
  id: string;
  userId: string;
  bookingNumber: string;
  providerId: string;
  packageId: string;
  bookingDate: Date;
  bookingTime: string;
  rescheduleCount?: number;
  totalAmount: { toString(): string };
  paymentMethod: Booking['paymentMethod'];
  paymentStatus: Booking['paymentStatus'];
  paymentTxnId: string | null;
  paymentRef: string | null;
  paidAt: Date | null;
  refundId: string | null;
  refundedAt: Date | null;
  refundError: string | null;
  refundAmount: { toString(): string } | null;
  refundedTotal?: { toString(): string } | null;
  status: Booking['status'];
  contactPhone: string | null;
  alternatePhone: string | null;
  cancelReason: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  provider?: {
    id: string;
    name: string;
    slug: string;
    imageUrl: string | null;
    location: string | null;
  };
  package?: {
    id: string;
    name: string;
    description: string | null;
    durationMinutes: number;
  };
  user?: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
  };
};

function serializeProviderSummary(
  provider: NonNullable<BookingRow['provider']>
): BookingProviderSummary {
  return {
    id: provider.id,
    name: provider.name,
    slug: provider.slug,
    imageUrl: provider.imageUrl,
    location: provider.location,
  };
}

function serializePackageSummary(pkg: NonNullable<BookingRow['package']>): BookingPackageSummary {
  return {
    id: pkg.id,
    name: pkg.name,
    description: pkg.description,
    durationMinutes: pkg.durationMinutes,
  };
}

export function serializeBooking(
  booking: BookingRow,
  options: { includeUser?: boolean } = {}
): Booking {
  // What the customer may do in the app. Admin actions are not limited by this.
  const customerCanChange =
    (booking.status === 'pending' || booking.status === 'confirmed') &&
    hoursUntilAppointment(booking.bookingDate, booking.bookingTime) >= BOOKING_FULL_REFUND_HOURS;
  return {
    canCancel: customerCanChange,
    canReschedule: customerCanChange && (booking.rescheduleCount ?? 0) < BOOKING_MAX_RESCHEDULES,
    rescheduleCount: booking.rescheduleCount ?? 0,
    changeNoticeHours: BOOKING_FULL_REFUND_HOURS,
    id: booking.id,
    userId: booking.userId,
    bookingNumber: booking.bookingNumber,
    providerId: booking.providerId,
    packageId: booking.packageId,
    bookingDate: toDateOnlyString({
      year: booking.bookingDate.getUTCFullYear(),
      month: booking.bookingDate.getUTCMonth() + 1,
      day: booking.bookingDate.getUTCDate(),
    }),
    bookingTime: booking.bookingTime,
    totalAmount: booking.totalAmount.toString(),
    paymentMethod: booking.paymentMethod,
    paymentStatus: booking.paymentStatus,
    paymentTxnId: booking.paymentTxnId,
    paymentRef: booking.paymentRef,
    paidAt: booking.paidAt?.toISOString() ?? null,
    refundId: booking.refundId,
    refundedAt: booking.refundedAt?.toISOString() ?? null,
    refundError: booking.refundError,
    refundAmount: booking.refundAmount?.toString() ?? null,
    refundedTotal: booking.refundedTotal?.toString() ?? '0',
    status: booking.status,
    contactPhone: booking.contactPhone,
    alternatePhone: booking.alternatePhone,
    cancelReason: booking.cancelReason,
    notes: booking.notes,
    createdAt: booking.createdAt.toISOString(),
    updatedAt: booking.updatedAt.toISOString(),
    ...(booking.provider ? { provider: serializeProviderSummary(booking.provider) } : {}),
    ...(booking.package ? { package: serializePackageSummary(booking.package) } : {}),
    ...(options.includeUser && booking.user
      ? {
          user: {
            id: booking.user.id,
            name: booking.user.name,
            email: booking.user.email,
            phone: booking.user.phone,
          },
        }
      : {}),
  };
}
