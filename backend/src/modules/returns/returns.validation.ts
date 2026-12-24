import { z } from 'zod';
import { RETURN_MAX_PHOTOS } from '@ecomm/shared';

const reasonType = z.enum(['customer_remorse', 'defective', 'wrong_item']);

export const createReturnSchema = z.object({
  orderId: z.string().uuid(),
  items: z
    .array(z.object({ orderItemId: z.string().uuid(), quantity: z.number().int().min(1).max(1000) }))
    .min(1, 'Choose at least one item')
    .max(50),
  reasonType,
  reason: z.string().trim().min(5, 'Please tell us why you are returning this (at least 5 characters)').max(500),
  photoUrls: z.array(z.string().trim().url().max(500)).max(RETURN_MAX_PHOTOS, `You can add up to ${RETURN_MAX_PHOTOS} photos`).optional(),
});

export const approveReturnSchema = z.object({
  note: z.string().trim().max(500).optional(),
  /** The admin may correct the reason, which decides whether shipping can be refunded. */
  reasonType: reasonType.optional(),
});

export const rejectReturnSchema = z.object({
  note: z.string().trim().min(3, 'Tell the customer why the return was rejected').max(500),
});

export const receiveReturnSchema = z.object({
  restock: z.boolean(),
  note: z.string().trim().max(500).optional(),
});

export const refundReturnSchema = z.object({
  /** Adds the shipping and platform fee. Only accepted for a defective or wrong item. */
  includeShipping: z.boolean().optional(),
});

export const closeReturnSchema = z.object({
  note: z.string().trim().min(3, 'Add a note explaining why the return is closed').max(500),
});

export const listReturnsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['requested', 'approved', 'rejected', 'received', 'refunded', 'closed']).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export type CreateReturnInput = z.infer<typeof createReturnSchema>;
export type ApproveReturnInput = z.infer<typeof approveReturnSchema>;
export type RejectReturnInput = z.infer<typeof rejectReturnSchema>;
export type ReceiveReturnInput = z.infer<typeof receiveReturnSchema>;
export type RefundReturnInput = z.infer<typeof refundReturnSchema>;
export type CloseReturnInput = z.infer<typeof closeReturnSchema>;
export type ListReturnsQuery = z.infer<typeof listReturnsQuerySchema>;
