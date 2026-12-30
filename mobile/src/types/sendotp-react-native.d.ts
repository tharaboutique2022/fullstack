/**
 * The SDK publishes its TypeScript source, which does not pass our strict type-check. tsconfig.json points the import
 * here instead, declaring only what lib/otpWidget.ts uses. Metro still bundles the real package.
 */
export declare const OTPWidget: {
  initializeWidget(widgetId: string, tokenAuth: string): Promise<void>;
  sendOTP(body: { identifier: string }): Promise<unknown>;
  retryOTP(body: { reqId: string; retryChannel?: number }): Promise<unknown>;
  verifyOTP(body: { reqId: string; otp: string }): Promise<unknown>;
};
