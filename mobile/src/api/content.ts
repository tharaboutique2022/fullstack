import type { ContentPageView, PublicSettings } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const contentApi = {
  settings: () => request<PublicSettings>('/api/settings/public'),
  page: (slug: string) => request<ContentPageView>(`/api/content/${encodeURIComponent(slug)}`),
};
