import type { NotificationType } from '@prisma/client';
import { prisma } from '../config/prisma';

export type PreferenceKey = 'orders' | 'bookings' | 'offers';

export const DEFAULT_PREFERENCES: Record<PreferenceKey, boolean> = { orders: true, bookings: true, offers: false };

/**
 * Which push preference governs a notification. Payment notifications follow the thing that was paid for;
 * `general` messages are marketing/offers and stay off until the customer opts in.
 */
export function preferenceKeyFor(type: NotificationType, entityType?: string | null): PreferenceKey {
  switch (type) {
    case 'booking':
    case 'reminder':
      return 'bookings';
    case 'payment':
    case 'review':
      return entityType === 'booking' ? 'bookings' : 'orders';
    case 'general':
      return 'offers';
    default:
      return 'orders'; // order, return
  }
}

export async function getPreferences(userId: string): Promise<Record<PreferenceKey, boolean>> {
  const row = await prisma.notificationPreference.findUnique({ where: { userId } });
  return row ? { orders: row.orders, bookings: row.bookings, offers: row.offers } : { ...DEFAULT_PREFERENCES };
}
