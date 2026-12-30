/**
 * MSG91 OTP widget logic with no React Native or SDK imports, so it can be tested with plain Node
 * (mobile/tests/otpFlow.test.mjs). The SDK is passed in by lib/otpWidget.ts.
 */

/** The three SDK calls we use. They resolve with MSG91's JSON even for errors, and reject on network failure. */
export interface OtpWidgetSdk {
  sendOTP: (body: { identifier: string }) => Promise<unknown>;
  retryOTP: (body: { reqId: string; retryChannel?: number }) => Promise<unknown>;
  verifyOTP: (body: { reqId: string; otp: string }) => Promise<unknown>;
}

/** MSG91's channel number for SMS. Without it the widget's own retry channel is used, which may be a voice call. */
const SMS_CHANNEL = 11;

type Action = 'send' | 'resend' | 'verify';

interface Reply {
  type?: unknown;
  message?: unknown;
  reqId?: unknown;
  'access-token'?: unknown;
}

export const OFFLINE_MESSAGE = 'No internet connection, or the service did not respond. Check your network and try again.';

const FALLBACK: Record<Action, string> = {
  send: 'We could not send the code. Please try again.',
  resend: 'We could not resend the code. Please try again.',
  verify: 'We could not check the code. Please try again.',
};

export class OtpError extends Error {}

/** MSG91 does not document its error codes, so the reply text is matched; anything unknown gets a plain fallback. */
export function otpErrorMessage(action: Action, raw: unknown): string {
  const text = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (/expire/.test(text)) return 'This code has expired. Tap "Resend code" or start again.';
  if (/limit|max|too many|exceed/.test(text)) return 'Too many attempts. Please wait a while and try again.';
  if (action === 'verify') {
    if (/already.*verif/.test(text)) return 'This code was already used. Request a new one.';
    if (/(otp|code).*(match|invalid|incorrect|wrong)|(invalid|incorrect|wrong).*(otp|code)/.test(text)) {
      return 'That code is not right. Check the SMS and try again.';
    }
  }
  return FALLBACK[action];
}

async function call(action: Action, run: () => Promise<unknown>): Promise<Reply> {
  let reply: Reply | undefined;
  try {
    reply = (await run()) as Reply | undefined;
  } catch {
    throw new OtpError(OFFLINE_MESSAGE);
  }
  if (reply?.type !== 'success') throw new OtpError(otpErrorMessage(action, reply?.message));
  return reply;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** `mobile` is the 10-digit number; MSG91 wants the country code without "+". */
export async function sendCode(sdk: OtpWidgetSdk, mobile: string): Promise<{ reqId: string }> {
  const reply = await call('send', () => sdk.sendOTP({ identifier: `91${mobile}` }));
  const reqId = text(reply.message);
  if (!reqId) throw new OtpError(FALLBACK.send);
  return { reqId };
}

export async function resendCode(sdk: OtpWidgetSdk, reqId: string): Promise<{ reqId: string }> {
  const reply = await call('resend', () => sdk.retryOTP({ reqId, retryChannel: SMS_CHANNEL }));
  return { reqId: text(reply.reqId) ?? reqId };
}

/**
 * The "send" button: a resend while a code is pending, otherwise a new request. A verified request cannot be resent,
 * and neither can one MSG91 refuses to resend, so `forget` drops it and the next send starts over.
 */
export async function requestCode(
  sdk: OtpWidgetSdk,
  mobile: string,
  pending: { reqId: string | null; verified: boolean },
  forget: () => void
): Promise<{ reqId: string }> {
  if (!pending.reqId || pending.verified) return sendCode(sdk, mobile);
  try {
    return await resendCode(sdk, pending.reqId);
  } catch (error) {
    // Offline or rate limited: the request is still the one to resend.
    const { message } = error as Error;
    if (message !== OFFLINE_MESSAGE && message !== otpErrorMessage('resend', 'limit')) forget();
    throw error;
  }
}

/** Returns the access token our server verifies. */
export async function verifyCode(sdk: OtpWidgetSdk, reqId: string, code: string): Promise<string> {
  const reply = await call('verify', () => sdk.verifyOTP({ reqId, otp: code }));
  const token = text(reply['access-token']) ?? text(reply.message);
  if (!token || token.length < 20) throw new OtpError(FALLBACK.verify);
  return token;
}

/**
 * What a failed call to our server means for the access token. MSG91 verifies a code only once, so the token is
 * kept for a retry unless the server says it is used up or refused (400 without field errors).
 */
export function isTokenSpent(error: unknown): boolean {
  const { status, details } = (error ?? {}) as { status?: unknown; details?: unknown };
  return status === 400 && !details;
}
