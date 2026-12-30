import { AppError } from '../../errors/AppError';
import { logger } from '../../utils/logger';

/** Server side of the MSG91 OTP widget: the app sends and checks the code with MSG91, we only confirm the result. */
export interface OtpWidgetVerifier {
  /** Returns the 10-digit Indian mobile number MSG91 verified for this access token. Throws otherwise. */
  verifyAccessToken(accessToken: string): Promise<string>;
}

// https://docs.msg91.com/otp-widget/verify-access-token
const VERIFY_URL = 'https://api.msg91.com/api/v5/widget/verifyAccessToken';
const INVALID_TOKEN = 701;
const ALREADY_VERIFIED = 702;

const unavailable = () =>
  new AppError('We could not confirm the code right now. Please try again shortly.', 503, 'INTERNAL_ERROR');

export class Msg91Widget implements OtpWidgetVerifier {
  constructor(private readonly config: { authKey: string }) {}

  async verifyAccessToken(accessToken: string): Promise<string> {
    let body: { type?: unknown; code?: unknown; message?: unknown };
    try {
      const response = await fetch(VERIFY_URL, {
        method: 'POST',
        headers: { authkey: this.config.authKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ 'access-token': accessToken }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      body = ((await response.json()) ?? {}) as typeof body;
    } catch (error) {
      logger.error('MSG91 widget verification failed', { error: error instanceof Error ? error.message : String(error) });
      throw unavailable();
    }

    // MSG91 answers errors with HTTP 200, so only an explicit success counts.
    if (body.type !== 'success') {
      // Log the numeric code only, never the reply text.
      // MSG91 sends the code as a number or a numeric string.
      const code = Number(body.code) || null;
      logger.warn('MSG91 widget refused a token', { msg91Code: code });
      if (code === ALREADY_VERIFIED) {
        throw AppError.badRequest('This verification was already used. Request a new OTP.');
      }
      if (code === INVALID_TOKEN) throw AppError.badRequest('Phone verification failed. Request a new OTP.');
      // Anything else (wrong or blocked auth key, MSG91 fault) is ours to fix: a 503 is reported, a new OTP would not help.
      throw unavailable();
    }

    // The verified identifier, e.g. "919999999999". An email or a non-Indian number is refused.
    const match = typeof body.message === 'string' ? /^91([6-9]\d{9})$/.exec(body.message) : null;
    if (!match) throw AppError.badRequest('No Indian mobile number was verified. Request a new OTP.');
    return match[1];
  }
}
