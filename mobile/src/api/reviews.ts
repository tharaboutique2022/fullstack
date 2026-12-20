import type {
  CreateProductReviewInput,
  CreateServiceReviewInput,
  Review,
  UpdateReviewInput,
} from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const reviewsApi = {
  listProductReviews: (productId: string) =>
    request<Review[]>(`/api/reviews/products/${productId}`),
  listMine: () => request<Review[]>('/api/reviews/mine'),
  createProductReview: (input: CreateProductReviewInput) =>
    request<Review>('/api/reviews/products', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  createServiceReview: (input: CreateServiceReviewInput) =>
    request<Review>('/api/reviews/services', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  update: (id: string, input: UpdateReviewInput) =>
    request<Review>(`/api/reviews/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  remove: (id: string) => request<null>(`/api/reviews/${id}`, { method: 'DELETE' }),
  report: (id: string, reason?: string) =>
    request<null>(`/api/reviews/${id}/report`, { method: 'POST', body: JSON.stringify({ reason }) }),
};
