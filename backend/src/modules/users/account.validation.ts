import { z } from 'zod';

export const deleteAccountSchema = z
  .object({
    password: z.string().min(1).max(200).optional(),
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code').optional(),
  })
  .refine((v) => v.password !== undefined || v.code !== undefined, 'Enter your password or the code we sent to your phone.');

export const deletionRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  note: z.string().trim().max(500).optional(),
});
