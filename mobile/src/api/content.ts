import type { ContentPageView, PublicSettings } from '@ecomm/shared/api.types';
import type { PublicBanner } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export const contentApi = {
  banners: () => request<PublicBanner[]>('/api/banners'),
  settings: () => request<PublicSettings>('/api/settings/public'),
  page: (slug: string) => request<ContentPageView>(`/api/content/${encodeURIComponent(slug)}`),
};
