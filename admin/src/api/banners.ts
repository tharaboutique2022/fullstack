import type { BannerLinkType } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export interface BannerForm {
  title: string;
  imageUrl: string;
  linkType: BannerLinkType;
  linkValue: string | null;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
}

export interface AdminBanner extends BannerForm {
  id: string;
  sortOrder: number;
}

export const bannersApi = {
  list: () => request<AdminBanner[]>('/api/admin/banners'),
  save: (id: string | null, body: BannerForm) =>
    request<AdminBanner>(id ? `/api/admin/banners/${id}` : '/api/admin/banners', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(body),
    }),
  reorder: (ids: string[]) => request<AdminBanner[]>('/api/admin/banners/order', { method: 'PUT', body: JSON.stringify({ ids }) }),
  remove: (id: string) => request<{ id: string }>(`/api/admin/banners/${id}`, { method: 'DELETE' }),
};
