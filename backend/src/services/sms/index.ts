import { env } from '../../config/env';
import { ConsoleSms } from './console.sms';
import { Msg91Sms } from './msg91.sms';
import type { SmsProvider } from './types';

export type { SmsProvider } from './types';

let current: SmsProvider | null = null;

/** The configured SMS provider (created on first use). The console provider is refused in production. */
export function getSms(): SmsProvider {
  if (!current) {
    if (env.sms.provider === 'msg91') {
      current = new Msg91Sms({ authKey: env.sms.msg91AuthKey, templateId: env.sms.msg91TemplateId });
    } else {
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
