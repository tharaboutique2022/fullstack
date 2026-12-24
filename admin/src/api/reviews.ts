import type { AdminReviewList } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export type ReviewFilter = 'reported' | 'all' | 'hidden';

export const reviewsApi = {
  list: (filter: ReviewFilter, page = 1, search?: string) => {
    const query = new URLSearchParams({ filter, page: String(page), pageSize: '20' });
    if (search) query.set('search', search);
    return request<AdminReviewList>(`/api/admin/reviews?${query.toString()}`);
  },
  hide: (id: string) => request<null>(`/api/admin/reviews/${id}/hide`, { method: 'POST', body: '{}' }),
  restore: (id: string) => request<null>(`/api/admin/reviews/${id}/restore`, { method: 'POST', body: '{}' }),
};
