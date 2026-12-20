import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { CONTENT_SLUGS, DEFAULT_FAQ, DEFAULT_PAGES, type ContentSlug } from './defaultContent';
import { PUBLIC_SETTING_KEYS, SETTING_DEFS, SETTING_KEYS, type SettingKey } from './settings.registry';

export type SettingsMap = Record<SettingKey, string>;

/** All settings, defaults filled in. One small query: the table has a few dozen rows at most. */
export async function getAllSettings(): Promise<SettingsMap> {
  const rows = await prisma.appSetting.findMany();
  const out = {} as SettingsMap;
  for (const key of SETTING_KEYS) out[key] = SETTING_DEFS[key].default;
  for (const row of rows) {
    if (row.key in SETTING_DEFS) out[row.key as SettingKey] = row.value;
  }
  return out;
}

export async function updateSettings(input: Partial<Record<SettingKey, string>>): Promise<SettingsMap> {
  const entries = Object.entries(input).filter(([key]) => key in SETTING_DEFS) as Array<[SettingKey, string]>;
  await prisma.$transaction(
    entries.map(([key, value]) =>
      prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
    )
  );
  return getAllSettings();
}

export interface FaqItem {
  q: string;
  a: string;
}

export function parseFaq(raw: string): FaqItem[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is FaqItem => !!x && typeof x.q === 'string' && typeof x.a === 'string' && !!x.q.trim())
      .map((x) => ({ q: x.q, a: x.a }));
  } catch {
    return [];
  }
}

/** The FAQ the owner saved, or the built-in starter list when none was saved. */
export function faqFrom(settings: SettingsMap): FaqItem[] {
  const saved = parseFaq(settings.faq);
  return saved.length ? saved : DEFAULT_FAQ;
}

export async function getPublicSettings() {
  const all = await getAllSettings();
  const pick = Object.fromEntries(PUBLIC_SETTING_KEYS.map((k) => [k, all[k]]));
  return {
    ...pick,
    faq: faqFrom(all),
    pages: CONTENT_SLUGS.map((slug) => ({ slug, title: DEFAULT_PAGES[slug].title })),
  };
}

// ---- Fees -----------------------------------------------------------------

export interface FeeConfig {
  platformFee: number;
  flatShippingFee: number;
  freeShippingAbove: number | null;
}

export function feeConfigFrom(settings: SettingsMap): FeeConfig {
  const above = settings.freeShippingAbove.trim();
  return {
    platformFee: Number(settings.platformFee) || 0,
    flatShippingFee: Number(settings.flatShippingFee) || 0,
    freeShippingAbove: above === '' || !Number.isFinite(Number(above)) ? null : Number(above),
  };
}

export async function getFeeConfig(): Promise<FeeConfig> {
  return feeConfigFrom(await getAllSettings());
}

// ---- Pages ----------------------------------------------------------------

export function isContentSlug(slug: string): slug is ContentSlug {
  return (CONTENT_SLUGS as readonly string[]).includes(slug);
}

export interface PageView {
  slug: string;
  title: string;
  body: string;
  updatedAt: string | null;
  isDraftDefault: boolean;
}

export async function getPage(slug: string): Promise<PageView> {
  if (!isContentSlug(slug)) throw AppError.notFound('Page not found');
  const row = await prisma.contentPage.findUnique({ where: { slug } });
  if (row) return { slug, title: row.title, body: row.body, updatedAt: row.updatedAt.toISOString(), isDraftDefault: false };
  const d = DEFAULT_PAGES[slug];
  return { slug, title: d.title, body: d.body, updatedAt: null, isDraftDefault: true };
}

export async function listPages(): Promise<PageView[]> {
  return Promise.all(CONTENT_SLUGS.map((slug) => getPage(slug)));
}

export async function savePage(slug: string, data: { title: string; body: string }): Promise<PageView> {
  if (!isContentSlug(slug)) throw AppError.notFound('Page not found');
  await prisma.contentPage.upsert({ where: { slug }, create: { slug, ...data }, update: data });
  return getPage(slug);
}
