import type { Booking } from '@ecomm/shared/api.types';

export function formatBookingSchedule(bookingDate: string, bookingTime: string): string {
  const [year, month, day] = bookingDate.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const monthName = date.toLocaleDateString('en-IN', { month: 'long' });
  const dayPadded = String(day).padStart(2, '0');
  return `${monthName} ${dayPadded} ${year} - ${bookingTime}`;
}

export function getBookingTitle(providerName?: string): string {
  if (!providerName) return 'Booked service';
  if (/mehandi|mehendi/i.test(providerName)) return 'Service for Mehandi';
  if (/makeup/i.test(providerName)) return 'Service for Makeup';
  if (/gym|fitness|trainer/i.test(providerName)) return 'Gym Trainer';
  return providerName;
}

export function getPackageLabel(packageName?: string): string {
  if (!packageName) return 'Service package';
  return `${packageName} package`;
}

/** The server decides (booking.canCancel); the app never re-derives the 24h rule. */
export function canCancelBooking(booking: Booking): boolean {
  return booking.canCancel;
}

/** Active booking that is inside the notice window: the app lets the customer neither cancel nor reschedule. */
export function isInsideCancellationWindow(booking: Booking): boolean {
  return (booking.status === 'pending' || booking.status === 'confirmed') && !booking.canCancel;
}

export function canRescheduleBooking(booking: Booking): boolean {
  return booking.canReschedule;
}

export function canRetryBookingPayment(booking: Booking): boolean {
  return (
    booking.paymentMethod === 'online' &&
    booking.paymentStatus !== 'paid' &&
    booking.status !== 'cancelled' &&
    booking.status !== 'no_show'
  );
}

export function getBookingStatusLabel(status: Booking['status']): string {
  const text = status.replace('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
