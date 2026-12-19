import type {
  AppNotification,
  NotificationPreferences,
  RegisterDeviceInput,
} from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const notificationsApi = {
  list: () => request<AppNotification[]>('/api/notifications'),
  unreadCount: () => request<{ count: number }>('/api/notifications/unread-count'),
  markRead: (id: string) =>
    request<AppNotification>(`/api/notifications/${id}/read`, { method: 'POST' }),
  preferences: () => request<NotificationPreferences>('/api/notifications/preferences'),
  updatePreferences: (input: Partial<NotificationPreferences>) =>
    request<NotificationPreferences>('/api/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  registerDevice: (input: RegisterDeviceInput) =>
    request<{ registered: boolean }>('/api/notifications/devices', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  unregisterDevice: (token: string) =>
    request<{ removed: boolean }>('/api/notifications/devices/unregister', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  markAllRead: () => request<null>('/api/notifications/read-all', { method: 'POST' }),
};
