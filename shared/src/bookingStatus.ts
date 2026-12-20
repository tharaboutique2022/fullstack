import type { BookingStatus } from './api.types';

/** Allowed admin status moves. `completed`, `cancelled` and `no_show` are final. */
export const BOOKING_STATUS_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled', 'no_show'],
  completed: [],
  cancelled: [],
  no_show: [],
};

/** Statuses that can only be set once the appointment has started. */
export const BOOKING_AFTER_START_STATUSES: readonly BookingStatus[] = ['completed', 'no_show'];

export function canTransitionBookingStatus(from: BookingStatus, to: BookingStatus): boolean {
  return BOOKING_STATUS_TRANSITIONS[from].includes(to);
}

/** A customer may reschedule at most this many times, and at least this many hours before the start. */
export const BOOKING_MAX_RESCHEDULES = 2;
export const BOOKING_RESCHEDULE_MIN_HOURS = 24;
