import type {
  CreateProductReviewInput,
  CreateServiceReviewInput,
  Review,
  UpdateReviewInput,
} from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const mediaApi = {
  /** Uploads one review photo; the server checks the file, resizes it and returns the stored image. */
  uploadReviewPhoto: (asset: { uri: string; mimeType?: string | null; fileName?: string | null }) => {
    const form = new FormData();
    form.append('purpose', 'review');
    form.append('file', {
      uri: asset.uri,
      name: asset.fileName ?? 'review.jpg',
      type: asset.mimeType ?? 'image/jpeg',
    } as unknown as Blob);
    return request<{ id: string; url: string }>('/api/media', { method: 'POST', body: form });
  },
};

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
