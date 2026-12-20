import type { BlockedDate } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export interface SlotBookings {
  date: string;
  capacity: number;
  slots: { time: string; booked: number; bookings: { id: string; bookingNumber: string; status: string; customer: string }[] }[];
}

export const availabilityApi = {
  blockedDates: (providerId: string) => request<BlockedDate[]>(`/api/admin/service-providers/${providerId}/blocked-dates`),
  block: (providerId: string, date: string, reason?: string) =>
    request<BlockedDate>(`/api/admin/service-providers/${providerId}/blocked-dates`, {
      method: 'POST',
      body: JSON.stringify({ date, reason: reason || null }),
    }),
  unblock: (providerId: string, blockedId: string) =>
    request<null>(`/api/admin/service-providers/${providerId}/blocked-dates/${blockedId}`, { method: 'DELETE' }),
  slotBookings: (providerId: string, date: string) =>
    request<SlotBookings>(`/api/admin/service-providers/${providerId}/slot-bookings?date=${date}`),
};
