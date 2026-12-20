import type {
  AuthPayload,
  ChangePasswordInput,
  LoginInput,
  OtpRequestResponse,
  OtpVerifyInput,
  OtpVerifyResult,
  RegisterInput,
  UpdateProfileInput,
  User,
} from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const authApi = {
  login: (input: LoginInput) =>
    request<AuthPayload>('/api/auth/login', { method: 'POST', body: JSON.stringify(input) }),
  register: (input: RegisterInput) =>
    request<AuthPayload>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  requestOtp: (phone: string) =>
    request<OtpRequestResponse>('/api/auth/otp/request', { method: 'POST', body: JSON.stringify({ phone }) }),
  verifyOtp: (input: OtpVerifyInput) =>
    request<OtpVerifyResult>('/api/auth/otp/verify', { method: 'POST', body: JSON.stringify(input) }),
  requestPhoneLink: (phone: string) =>
    request<OtpRequestResponse>('/api/auth/me/phone/request', { method: 'POST', body: JSON.stringify({ phone }) }),
  verifyPhoneLink: (body: { phone: string; code: string }) =>
    request<User>('/api/auth/me/phone/verify', { method: 'POST', body: JSON.stringify(body) }),
  me: () => request<User>('/api/auth/me'),
  updateProfile: (body: UpdateProfileInput) =>
    request<User>('/api/auth/me', { method: 'PATCH', body: JSON.stringify(body) }),
  forgotPassword: (email: string) =>
    request<{ message: string; devOtp?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (body: { email: string; otp: string; password: string }) =>
    request<null>('/api/auth/reset-password', { method: 'POST', body: JSON.stringify(body) }),
  logout: (refreshToken: string) =>
    request<null>('/api/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) }),
  changePassword: (body: ChangePasswordInput) =>
    request<AuthPayload>('/api/auth/me/password', { method: 'PATCH', body: JSON.stringify(body) }),
};
