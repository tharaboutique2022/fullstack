import type { SmsProvider } from './types';

/** Development only: prints the code to the server log (the number is masked). Production refuses to start with it. */
export class ConsoleSms implements SmsProvider {
  async sendOtp(phone: string, code: string): Promise<void> {
    console.info(`[sms:dev] code ${code} for ******${phone.slice(-4)}`);
  }
}
