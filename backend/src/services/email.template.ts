import { env } from '../config/env';
import { getAllSettings, type SettingsMap } from '../modules/settings/settings.service';
import { SETTING_DEFS, type SettingKey } from '../modules/settings/settings.registry';

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A saved value only: the built-in support contacts are placeholders and must not reach customers. */
const saved = (settings: SettingsMap, key: SettingKey) =>
  settings[key] === SETTING_DEFS[key].default ? '' : settings[key].trim();

export function renderEmailHtml(text: string, settings: SettingsMap): string {
  const name = env.appName;
  const logo = saved(settings, 'emailLogoUrl');
  const header = /^https:\/\//.test(logo)
    ? `<img src="${escape(logo)}" alt="${escape(name)}" style="max-height:64px;max-width:220px">`
    : `<span style="font-size:22px;font-weight:700;color:#ffffff">${escape(name)}</span>`;
  const footer = [
    saved(settings, 'legalName') || name,
    saved(settings, 'businessAddress'),
    [saved(settings, 'supportPhone'), saved(settings, 'supportEmail')].filter(Boolean).join(' | '),
    saved(settings, 'gstin') && `GSTIN: ${saved(settings, 'gstin')}`,
  ]
    .filter(Boolean)
    .map((line) => escape(line).replace(/\n/g, '<br>'))
    .join('<br>');

  return `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#faf7f5;font-family:Arial,Helvetica,sans-serif;color:#2b2b2b">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden">
<div style="padding:20px 24px;text-align:center;background:${/^https:/.test(logo) ? '#ffffff' : '#7C2D3E'}">${header}</div>
<div style="padding:24px;font-size:15px;line-height:1.6">${escape(text).replace(/\n/g, '<br>')}</div>
<div style="padding:16px 24px;border-top:1px solid #eeeeee;font-size:12px;line-height:1.6;color:#777777;text-align:center">${footer}</div>
</div></body></html>`;
}

/** The HTML part for an email, or nothing if the settings cannot be read (the text part is still sent). */
export async function emailHtml(text: string): Promise<string | undefined> {
  try {
    return renderEmailHtml(text, await getAllSettings());
  } catch {
    return undefined;
  }
}
