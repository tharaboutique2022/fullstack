/**
 * Every admin-editable setting, with its safe default. Values are stored as strings in `app_settings`.
 * A missing row means "use the default", so a fresh database works with no seeding.
 */
export interface SettingDef {
  default: string;
  kind: 'text' | 'money' | 'moneyOrEmpty' | 'version' | 'bool' | 'percent';
  max?: number;
}

export const SETTING_DEFS = {
  // Support (shown on the Help screen)
  supportEmail: { default: 'support@tharaboutique.com', kind: 'text', max: 200 },
  supportPhone: { default: '+919876543210', kind: 'text', max: 30 },
  supportWhatsapp: { default: '919876543210', kind: 'text', max: 30 },
  supportHours: { default: 'Mon to Sat, 10:00 am to 7:00 pm IST', kind: 'text', max: 200 },
  // Order fees (rupees). Server-side only: the app displays what the quote returns.
  flatShippingFee: { default: '44', kind: 'money' },
  platformFee: { default: '7', kind: 'money' },
  freeShippingAbove: { default: '', kind: 'moneyOrEmpty' },
  // Delivery area. Orders and saved addresses are limited to these pincodes (comma separated, whole or prefix).
  // Defaults: Tamil Nadu (60 to 64) without the Puducherry pincodes in that range. Empty allowed list = no limit.
  deliveryPincodePrefixes: { default: '60,61,62,63,64', kind: 'text', max: 2000 },
  deliveryBlockedPincodes: {
    default: '605001,605002,605003,605004,605005,605006,605007,605008,605009,605010,605011,605013,605014,607402,6096',
    kind: 'text',
    max: 2000,
  },
  // Logo shown at the top of emails (a public https image URL). Empty = the business name as text.
  emailLogoUrl: { default: '', kind: 'text', max: 500 },
  // App version gate and maintenance mode (task 4.3)
  iosMinVersion: { default: '1.0.0', kind: 'version' },
  iosLatestVersion: { default: '1.0.0', kind: 'version' },
  androidMinVersion: { default: '1.0.0', kind: 'version' },
  androidLatestVersion: { default: '1.0.0', kind: 'version' },
  iosStoreUrl: { default: '', kind: 'text', max: 300 },
  androidStoreUrl: { default: '', kind: 'text', max: 300 },
  maintenanceMode: { default: 'false', kind: 'bool' },
  maintenanceMessage: { default: 'We are doing some quick maintenance. Please try again in a little while.', kind: 'text', max: 400 },
  // Invoices (task 4.4). Leave gstin empty to issue plain receipts.
  gstin: { default: '', kind: 'text', max: 15 },
  legalName: { default: '', kind: 'text', max: 200 },
  businessAddress: { default: '', kind: 'text', max: 500 },
  businessState: { default: '', kind: 'text', max: 60 },
  gstRatePercent: { default: '18', kind: 'percent' },
  // FAQ shown on the Help screen: JSON array of { q, a }
  faq: { default: '[]', kind: 'text', max: 20000 },
} as const satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTING_DEFS;
export const SETTING_KEYS = Object.keys(SETTING_DEFS) as SettingKey[];

/** Settings any visitor may read (no secrets here: these are shown on screens and web pages anyway). */
export const PUBLIC_SETTING_KEYS: SettingKey[] = [
  'supportEmail',
  'supportPhone',
  'supportWhatsapp',
  'supportHours',
  'flatShippingFee',
  'platformFee',
  'freeShippingAbove',
];
