import { z } from 'zod';
import { REVIEW_MAX_PHOTOS } from '@ecomm/shared';

const photoUrls = z.array(z.string().trim().url().max(500)).max(REVIEW_MAX_PHOTOS, `You can add up to ${REVIEW_MAX_PHOTOS} photos`);

const reviewBodySchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
  photoUrls: photoUrls.optional(),
});

export const createProductReviewSchema = reviewBodySchema.extend({
  productId: z.string().uuid(),
  orderId: z.string().uuid(),
});

export const createServiceReviewSchema = reviewBodySchema.extend({
  providerId: z.string().uuid(),
  bookingId: z.string().uuid(),
});

export const updateReviewSchema = z
  .object({
    rating: z.coerce.number().int().min(1).max(5).optional(),
    comment: z.string().trim().max(1000).optional(),
    photoUrls: photoUrls.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const reportReviewSchema = z.object({ reason: z.string().trim().max(300).optional() });

export const listAdminReviewsQuerySchema = z.object({
  filter: z.enum(['all', 'reported', 'hidden']).default('reported'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(100).optional(),
});
export type ListAdminReviewsQuery = z.infer<typeof listAdminReviewsQuerySchema>;
