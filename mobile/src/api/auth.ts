import type {
  AuthPayload,
  ChangePasswordInput,
  LoginInput,
  OtpVerifyResult,
  RegisterInput,
  UpdateProfileInput,
  User,
  WidgetLoginInput,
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
  widgetLogin: (input: WidgetLoginInput) =>
    request<OtpVerifyResult>('/api/auth/otp/widget', { method: 'POST', body: JSON.stringify(input) }),
  widgetLinkPhone: (accessToken: string) =>
    request<User>('/api/auth/me/phone/widget', { method: 'POST', body: JSON.stringify({ accessToken }) }),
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
