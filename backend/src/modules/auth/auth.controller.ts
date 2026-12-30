import type { Request, Response } from 'express';
import * as authService from './auth.service';
import * as otpService from './otp.service';
import * as widgetService from './otpWidget.service';
import { sendSuccess } from '../../utils/apiResponse';
import { asyncHandler } from '../../utils/asyncHandler';
import { getValidatedBody } from '../../utils/validatedRequest';
import type {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  UpdateProfileInput,
  OtpRequestInput,
  OtpVerifyInput,
  LinkPhoneVerifyInput,
  WidgetLoginInput,
  WidgetLinkInput,
} from './auth.validation';

export const register = asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.registerUser(getValidatedBody<RegisterInput>(req));
  sendSuccess(res, result, 'Registration successful', 201);
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.loginUser(getValidatedBody<LoginInput>(req));
  sendSuccess(res, result, 'Login successful');
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = getValidatedBody<{ refreshToken: string }>(req);
  const result = await authService.refreshSession(refreshToken);
  sendSuccess(res, result, 'Session refreshed');
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = getValidatedBody<{ refreshToken: string }>(req);
  await authService.logoutSession(refreshToken);
  sendSuccess(res, null, 'Logged out');
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const user = await authService.getCurrentUser(req.user!.id);
  sendSuccess(res, user, 'Profile fetched successfully');
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  const user = await authService.updateProfile(
    req.user!.id,
    getValidatedBody<UpdateProfileInput>(req)
  );
  sendSuccess(res, user, 'Profile updated successfully');
});

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.requestPasswordReset(getValidatedBody<ForgotPasswordInput>(req));
  sendSuccess(res, result, result.message);
});

export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const session = await authService.changePassword(req.user!.id, getValidatedBody(req));
  sendSuccess(res, session, 'Password changed successfully');
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  await authService.resetPasswordWithOtp(getValidatedBody<ResetPasswordInput>(req));
  sendSuccess(res, null, 'Password reset successfully');
});

export const requestOtp = asyncHandler(async (req: Request, res: Response) => {
  const result = await otpService.requestOtp(getValidatedBody<OtpRequestInput>(req).phone);
  sendSuccess(res, result, result.message);
});

export const verifyOtp = asyncHandler(async (req: Request, res: Response) => {
  const result = await otpService.verifyOtpLogin(getValidatedBody<OtpVerifyInput>(req));
  sendSuccess(res, result, result.status === 'ok' ? 'Login successful' : 'Name and email are needed to create your account');
});

export const requestPhoneLinkOtp = asyncHandler(async (req: Request, res: Response) => {
  const result = await otpService.requestOtp(getValidatedBody<OtpRequestInput>(req).phone, req.user!.id);
  sendSuccess(res, result, result.message);
});

export const verifyPhoneLinkOtp = asyncHandler(async (req: Request, res: Response) => {
  const user = await otpService.verifyOtpLink(req.user!.id, getValidatedBody<LinkPhoneVerifyInput>(req));
  sendSuccess(res, user, 'Phone number verified');
});

export const widgetLogin = asyncHandler(async (req: Request, res: Response) => {
  const result = await widgetService.widgetLogin(getValidatedBody<WidgetLoginInput>(req));
  sendSuccess(res, result, result.status === 'ok' ? 'Login successful' : 'Name and email are needed to create your account');
});

export const widgetLinkPhone = asyncHandler(async (req: Request, res: Response) => {
  const user = await widgetService.widgetLink(req.user!.id, getValidatedBody<WidgetLinkInput>(req).accessToken);
  sendSuccess(res, user, 'Phone number verified');
});
