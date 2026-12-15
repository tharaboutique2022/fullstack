import type { OrderStatus } from './api.types';

/** Allowed admin status moves. `delivered` and `cancelled` are final. */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'shipped', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}

/** An online order that is still unpaid after this long is cancelled automatically. */
export const UNPAID_ORDER_EXPIRY_MINUTES = 30;
