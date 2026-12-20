import type { AdminSettingsResponse, ContentPageView } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const settingsApi = {
  get: () => request<AdminSettingsResponse>('/api/admin/settings'),
  save: (body: Record<string, unknown>) =>
    request<AdminSettingsResponse>('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) }),
  pages: () => request<ContentPageView[]>('/api/admin/content'),
  savePage: (slug: string, body: { title: string; body: string }) =>
    request<ContentPageView>(`/api/admin/content/${slug}`, { method: 'PUT', body: JSON.stringify(body) }),
};
