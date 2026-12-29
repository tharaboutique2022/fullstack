import { z } from 'zod';
import { widgetTokenSchema } from '../auth/auth.validation';

export const deleteAccountSchema = z
  .object({
    password: z.string().min(1).max(200).optional(),
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code').optional(),
    accessToken: widgetTokenSchema.optional(),
  })
  .refine(
    (v) => v.password !== undefined || v.code !== undefined || v.accessToken !== undefined,
    'Enter your password or verify the code sent to your phone.'
  );

export const deletionRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  note: z.string().trim().max(500).optional(),
});
