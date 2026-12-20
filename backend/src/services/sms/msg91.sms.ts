import type { SmsProvider } from './types';

/** MSG91 Flow API (OTP template). Live SMS needs the DLT-approved template id. */
export class Msg91Sms implements SmsProvider {
  constructor(private readonly config: { authKey: string; templateId: string }) {}

  async sendOtp(phone: string, code: string): Promise<void> {
    const response = await fetch('https://control.msg91.com/api/v5/flow', {
      method: 'POST',
      headers: { authkey: this.config.authKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        template_id: this.config.templateId,
        short_url: '0',
        recipients: [{ mobiles: `91${phone}`, otp: code }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`MSG91 request failed with status ${response.status}`);
  }
}
