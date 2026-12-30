import { z } from 'zod';
import { indianMobileSchema, optionalIndianMobileSchema } from '../../utils/phone.validation';

/** Emails are stored and looked up in lowercase, so one address can never own two accounts. */
const emailSchema = z.string().trim().toLowerCase().email('Invalid email address');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: emailSchema,
  phone: optionalIndianMobileSchema,
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).optional(),
  phone: z
    .union([indianMobileSchema, z.literal('').transform(() => null), z.null()])
    .optional(),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  email: emailSchema,
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(6, 'Password must be at least 6 characters'),
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const otpRequestSchema = z.object({ phone: indianMobileSchema });

export const otpVerifySchema = z.object({
  phone: indianMobileSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').optional(),
  email: emailSchema.optional(),
});

export const linkPhoneVerifySchema = z.object({
  phone: indianMobileSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

/** MSG91 widget access token (a JWT). The phone number comes from MSG91's reply, never from the client. */
export const widgetTokenSchema = z.string().trim().min(20).max(4096);

export const widgetLoginSchema = z.object({
  accessToken: widgetTokenSchema,
  name: z.string().trim().min(2, 'Name must be at least 2 characters').optional(),
  email: emailSchema.optional(),
});

export const widgetLinkSchema = z.object({ accessToken: widgetTokenSchema });

export type WidgetLoginInput = z.infer<typeof widgetLoginSchema>;
export type WidgetLinkInput = z.infer<typeof widgetLinkSchema>;
export type OtpRequestInput = z.infer<typeof otpRequestSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type LinkPhoneVerifyInput = z.infer<typeof linkPhoneVerifySchema>;
