import { z } from 'zod';
import { SETTING_DEFS, SETTING_KEYS, type SettingKey } from './settings.registry';
import { parseFaq } from './settings.service';
import { isPincodeList } from '../addresses/delivery';

const VERSION = /^\d{1,4}(\.\d{1,4}){0,2}$/;

function fieldSchema(key: SettingKey): z.ZodType<string> {
  const def = SETTING_DEFS[key];
  const max = 'max' in def ? def.max : 200;
  switch (def.kind) {
    case 'money':
      return z.coerce.number().min(0).max(100000).transform((n) => String(n));
    case 'moneyOrEmpty':
      return z
        .union([z.literal(''), z.null(), z.coerce.number().min(0).max(10000000)])
        .transform((v) => (v === '' || v === null ? '' : String(v)));
    case 'percent':
      return z.coerce.number().min(0).max(100).transform((n) => String(n));
    case 'bool':
      return z.union([z.boolean(), z.enum(['true', 'false'])]).transform((v) => String(v));
    case 'version':
      return z.string().trim().regex(VERSION, 'Use a version like 1.4.0');
    default:
      if (key === 'faq') {
        return z
          .union([z.string(), z.array(z.object({ q: z.string().max(300), a: z.string().max(3000) }))])
          .transform((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
          .refine((v) => { try { const raw: unknown = JSON.parse(v); return Array.isArray(raw) && parseFaq(v).length === raw.length; } catch { return false; } }, "FAQ must be a list where every item has a question and an answer");
      }
      if (key === 'deliveryPincodePrefixes' || key === 'deliveryBlockedPincodes') {
        return z
          .string()
          .trim()
          .max(max)
          .refine(isPincodeList, 'Use pincodes or their first digits, separated by commas');
      }
      if (key === 'gstin') {
        return z
          .string()
          .trim()
          .toUpperCase()
          .refine((v) => v === '' || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), 'GSTIN must be 15 characters like 29ABCDE1234F1Z5');
      }
      return z.string().trim().max(max);
  }
}

export const updateSettingsSchema = z.object(
  Object.fromEntries(SETTING_KEYS.map((k) => [k, fieldSchema(k).optional()])) as Record<SettingKey, z.ZodOptional<z.ZodType<string>>>
);

export const savePageSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(60000),
});
