export interface SmsProvider {
  /** Sends a one-time code to a 10-digit Indian mobile number. Throws on failure. */
  sendOtp(phone: string, code: string): Promise<void>;
}
