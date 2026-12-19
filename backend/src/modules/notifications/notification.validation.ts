import { z } from 'zod';
import { isExpoPushToken } from '../../services/push.service';

export const registerDeviceSchema = z.object({
  token: z.string().trim().max(200).refine(isExpoPushToken, 'Not a valid Expo push token'),
  platform: z.enum(['ios', 'android']),
  deviceName: z.string().trim().max(80).optional().nullable(),
});

export const unregisterDeviceSchema = z.object({
  token: z.string().trim().min(1).max(200),
});

export const updatePreferencesSchema = z
  .object({
    orders: z.boolean().optional(),
    bookings: z.boolean().optional(),
    offers: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one preference');

export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
