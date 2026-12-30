import { OTPWidget } from '@msg91comm/sendotp-react-native';
import { env } from '@/config/env';
import type { OtpWidgetSdk } from './otpFlow';

/** Phone OTP needs the widget ID and token from the build config (see docs/ENV.md). */
export const isOtpConfigured = Boolean(env.msg91WidgetId && env.msg91WidgetToken);

if (isOtpConfigured) {
  void OTPWidget.initializeWidget(env.msg91WidgetId, env.msg91WidgetToken);
}

export const otpSdk: OtpWidgetSdk = {
  sendOTP: (body) => OTPWidget.sendOTP(body),
  retryOTP: (body) => OTPWidget.retryOTP(body),
  verifyOTP: (body) => OTPWidget.verifyOTP(body),
};
