import { appointmentStartsAt as startsAtFromDateOnly, hoursUntilAppointment as hoursFromDateOnly, toDateOnlyString } from '@ecomm/shared';

export { BOOKING_FULL_REFUND_HOURS, parseSlotMinutes } from '@ecomm/shared';

/** `bookingDate` is a Postgres DATE read as UTC midnight of the calendar day. */
function toDateOnly(bookingDate: Date): string {
  return toDateOnlyString({
    year: bookingDate.getUTCFullYear(),
    month: bookingDate.getUTCMonth() + 1,
    day: bookingDate.getUTCDate(),
  });
}

export function appointmentStartsAt(bookingDate: Date, slotTime: string): Date {
  return startsAtFromDateOnly(toDateOnly(bookingDate), slotTime);
}

export function hoursUntilAppointment(bookingDate: Date, slotTime: string, now: Date = new Date()): number {
  return hoursFromDateOnly(toDateOnly(bookingDate), slotTime, now);
}
