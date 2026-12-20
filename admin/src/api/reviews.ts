import type { AdminReviewList } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export type ReviewFilter = 'reported' | 'all' | 'hidden';

export const reviewsApi = {
  list: (filter: ReviewFilter) => request<AdminReviewList>(`/api/admin/reviews?filter=${filter}&pageSize=50`),
  hide: (id: string) => request<null>(`/api/admin/reviews/${id}/hide`, { method: 'POST', body: '{}' }),
  restore: (id: string) => request<null>(`/api/admin/reviews/${id}/restore`, { method: 'POST', body: '{}' }),
};
