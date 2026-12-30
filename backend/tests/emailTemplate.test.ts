import { describe, expect, it } from 'vitest';
import { renderEmailHtml } from '../src/services/email.template';
import { SETTING_DEFS, SETTING_KEYS } from '../src/modules/settings/settings.registry';
import type { SettingsMap } from '../src/modules/settings/settings.service';

const defaults = Object.fromEntries(SETTING_KEYS.map((k) => [k, SETTING_DEFS[k].default])) as SettingsMap;

describe('email template', () => {
  it('escapes the message and leaves out the placeholder support contacts', () => {
    const html = renderEmailHtml('Hello <b>\nOrder placed', defaults);
    expect(html).toContain('Hello &lt;b&gt;<br>Order placed');
    expect(html).not.toContain(SETTING_DEFS.supportPhone.default);
    expect(html).not.toContain('<img');
  });

  it('shows the saved logo and business details', () => {
    const html = renderEmailHtml('Hi', {
      ...defaults,
      emailLogoUrl: 'https://example.com/logo.png',
      businessAddress: '12 Main Road\nChennai',
      supportPhone: '+919000000000',
    });
    expect(html).toContain('<img src="https://example.com/logo.png"');
    expect(html).toContain('12 Main Road<br>Chennai');
    expect(html).toContain('+919000000000');
  });
});
