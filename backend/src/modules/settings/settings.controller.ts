import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getValidatedBody } from '../../utils/validatedRequest';
import { env } from '../../config/env';
import { renderMarkdown, htmlPage, escapeHtml } from './markdown';
import * as settingsService from './settings.service';
import { SETTING_DEFS, type SettingKey } from './settings.registry';

export const getPublicSettings = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, await settingsService.getPublicSettings(), 'Settings fetched successfully');
});

export const getContentPage = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await settingsService.getPage(String(req.params.slug)), 'Page fetched successfully');
});

/** Public web page for the stores' policy URLs. */
export async function legalPage(req: Request, res: Response): Promise<void> {
  const slug = String(req.params.slug ?? '');
  if (!settingsService.isContentSlug(slug)) {
    res.status(404).type('text/html').send(htmlPage('Not found', '<p>This page does not exist.</p>', env.appName));
    return;
  }
  try {
    const page = await settingsService.getPage(slug);
    const updated = page.updatedAt ? `<p><small>Last updated ${escapeHtml(page.updatedAt.slice(0, 10))}</small></p>` : '';
    res.status(200).type('text/html').send(htmlPage(page.title, updated + renderMarkdown(page.body), env.appName));
  } catch {
    res.status(503).type('text/html').send(htmlPage('Unavailable', '<p>Please try again in a moment.</p>', env.appName));
  }
}

function adminSettingsView(all: Record<SettingKey, string>) {
  return { settings: all, defaults: Object.fromEntries(Object.entries(SETTING_DEFS).map(([k, d]) => [k, d.default])) };
}

export const getAdminSettings = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, adminSettingsView(await settingsService.getAllSettings()));
});

export const updateAdminSettings = asyncHandler(async (req: Request, res: Response) => {
  const input = getValidatedBody<Partial<Record<SettingKey, string>>>(req);
  sendSuccess(res, adminSettingsView(await settingsService.updateSettings(input)), 'Settings saved');
});

export const listAdminPages = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, await settingsService.listPages());
});

export const saveAdminPage = asyncHandler(async (req: Request, res: Response) => {
  const body = getValidatedBody<{ title: string; body: string }>(req);
  sendSuccess(res, await settingsService.savePage(String(req.params.slug), body), 'Page saved');
});
