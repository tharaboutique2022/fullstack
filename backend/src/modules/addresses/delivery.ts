import { AppError } from '../../errors/AppError';
import { SETTING_DEFS } from '../settings/settings.registry';
import { getAllSettings, type SettingsMap } from '../settings/settings.service';

export const OUTSIDE_DELIVERY_AREA = 'Sorry, we currently deliver only within Tamil Nadu. Please use a Tamil Nadu pincode.';

const parse = (raw: string) => raw.split(/[\s,;]+/).filter(Boolean);
export const isPincodeList = (raw: string) => parse(raw).every((entry) => /^\d{1,6}$/.test(entry));

/** A value that cannot be read falls back to the default, never to "deliver everywhere". */
function list(settings: SettingsMap, key: 'deliveryPincodePrefixes' | 'deliveryBlockedPincodes') {
  return parse(isPincodeList(settings[key]) ? settings[key] : SETTING_DEFS[key].default);
}

/** Rejects a pincode outside the delivery area set in admin. */
export async function assertDeliverable(pincode: string) {
  const settings = await getAllSettings();
  const allowed = list(settings, 'deliveryPincodePrefixes');
  const matches = (entries: string[]) => entries.some((entry) => pincode.startsWith(entry));
  if ((allowed.length && !matches(allowed)) || matches(list(settings, 'deliveryBlockedPincodes'))) {
    throw AppError.badRequest(OUTSIDE_DELIVERY_AREA);
  }
}
