import { parseDateOnly } from './dates';

/** Cancel at least this many hours before the appointment to cancel in the app (and get a full refund). */
export const BOOKING_FULL_REFUND_HOURS = 24;

const IST_OFFSET_MINUTES = 5 * 60 + 30; // Asia/Kolkata has no DST

/** Parses slots like "10:00 AM", "01:30 PM" or "13:30" into minutes after midnight. */
export function parseSlotMinutes(slot: string): number | null {
  const match = /^\s*(\d{1,2}):(\d{2})\s*(AM|PM)?\s*$/i.exec(slot);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = meridiem === 'AM' ? hours % 12 : (hours % 12) + 12;
  } else if (hours > 23) {
    return null;
  }
  return hours * 60 + minutes;
}

/**
 * The instant an appointment starts, from its calendar date (YYYY-MM-DD) and slot in Asia/Kolkata.
 * An unparseable slot counts as the start of that day (earliest), so it can never allow a late cancel.
 */
export function appointmentStartsAt(dateOnly: string, slotTime: string): Date {
  const { year, month, day } = parseDateOnly(dateOnly);
  const minutes = parseSlotMinutes(slotTime) ?? 0;
  return new Date(Date.UTC(year, month - 1, day) + (minutes - IST_OFFSET_MINUTES) * 60_000);
}

export function hoursUntilAppointment(dateOnly: string, slotTime: string, now: Date = new Date()): number {
  return (appointmentStartsAt(dateOnly, slotTime).getTime() - now.getTime()) / 3_600_000;
}

export function isFullRefundWindow(dateOnly: string, slotTime: string, now: Date = new Date()): boolean {
  return hoursUntilAppointment(dateOnly, slotTime, now) >= BOOKING_FULL_REFUND_HOURS;
}
