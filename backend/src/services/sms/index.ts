import { env } from '../../config/env';
import { ConsoleSms } from './console.sms';
import { Msg91Sms } from './msg91.sms';
import { Msg91Widget, type OtpWidgetVerifier } from './msg91.widget';
import { AppError } from '../../errors/AppError';
import type { SmsProvider } from './types';

export type { SmsProvider } from './types';
export type { OtpWidgetVerifier } from './msg91.widget';

let current: SmsProvider | null = null;

/** The configured SMS provider (created on first use). The console provider is refused in production. */
export function getSms(): SmsProvider {
  if (!current) {
    if (env.sms.provider === 'msg91') {
      current = new Msg91Sms({ authKey: env.sms.msg91AuthKey, templateId: env.sms.msg91TemplateId });
    } else {
      if (env.sms.provider === 'widget') throw new Error('SMS_PROVIDER=widget sends no SMS from the server');
      if (env.isProduction) throw new Error('SMS_PROVIDER=console is not allowed in production');
      current = new ConsoleSms();
    }
  }
  return current;
}

/** Test helper: replace (or, with null, reset) the provider. */
export function setSmsForTests(provider: SmsProvider | null): void {
  current = provider;
}

let widget: OtpWidgetVerifier | null = null;

/** MSG91 widget token checks. Available whenever the auth key is set, so a switch to DLT keeps older apps working. */
export function getOtpWidget(): OtpWidgetVerifier {
  if (!widget) {
    if (!env.sms.msg91AuthKey) {
      throw new AppError('OTP verification is not set up on this server.', 503, 'INTERNAL_ERROR');
    }
    widget = new Msg91Widget({ authKey: env.sms.msg91AuthKey });
  }
  return widget;
}

/** Test helper: replace (or, with null, reset) the verifier. */
export function setOtpWidgetForTests(verifier: OtpWidgetVerifier | null): void {
  widget = verifier;
}
