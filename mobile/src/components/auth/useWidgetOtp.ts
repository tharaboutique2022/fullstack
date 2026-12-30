import { useRef, useState } from 'react';
import { ApiClientError } from '@ecomm/shared/apiClient';
import { getErrorMessage } from '@/lib/apiClient';
import { isTokenSpent, OFFLINE_MESSAGE, OtpError, requestCode, verifyCode } from '@/lib/otpFlow';
import { otpSdk } from '@/lib/otpWidget';
import { useCountdown } from './useCountdown';

const RESEND_SECONDS = 30;

export const isCodeComplete = (code: string) => /^\d{4,8}$/.test(code);

/** A failed send/verify/submit as a message for the screen. Our API client throws a plain Error when offline. */
export function otpFailureMessage(error: unknown): string {
  if (error instanceof OtpError || error instanceof ApiClientError) return getErrorMessage(error);
  return OFFLINE_MESSAGE;
}

/** One phone verification with the MSG91 widget: send, resend, and turn the typed code into an access token. */
export function useWidgetOtp() {
  const countdown = useCountdown();
  const reqId = useRef<string | null>(null);
  const token = useRef<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run<T>(task: () => Promise<T>): Promise<T> {
    setBusy(true);
    try {
      return await task();
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    reqId.current = null;
    token.current = null;
    setSent(false);
  }

  /** First send, or resend while a code is pending. `mobile` is the 10-digit number. */
  function send(mobile: string) {
    return run(async () => {
      const pending = { reqId: reqId.current, verified: token.current !== null };
      const result = await requestCode(otpSdk, mobile, pending, () => {
        reqId.current = null;
      });
      reqId.current = result.reqId;
      token.current = null;
      setSent(true);
      countdown.start(RESEND_SECONDS);
    });
  }

  /** Checks the code once; a retry after a network or server failure reuses the same token. */
  function getAccessToken(code: string) {
    return run(async () => {
      if (!token.current) {
        if (!reqId.current) throw new OtpError('Request a new code.');
        token.current = await verifyCode(otpSdk, reqId.current, code);
      }
      return token.current;
    });
  }

  /** Call with the error from our server; returns true when a new code is needed. */
  function handleServerError(error: unknown): boolean {
    if (!isTokenSpent(error)) return false;
    reset();
    return true;
  }

  return { sent, busy, resendIn: countdown.seconds, send, getAccessToken, handleServerError, reset };
}
