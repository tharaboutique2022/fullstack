import type { AppConfig } from '@ecomm/shared';
import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getAllSettings } from './settings.service';

export async function buildAppConfig(): Promise<AppConfig> {
  const s = await getAllSettings();
  return {
    ios: { minVersion: s.iosMinVersion, latestVersion: s.iosLatestVersion, storeUrl: s.iosStoreUrl },
    android: { minVersion: s.androidMinVersion, latestVersion: s.androidLatestVersion, storeUrl: s.androidStoreUrl },
    maintenance: { enabled: s.maintenanceMode === 'true', message: s.maintenanceMessage },
  };
}

/** Public. The app calls it at start and when it returns to the foreground, and fails open if this call fails. */
export const getAppConfig = asyncHandler(async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  sendSuccess(res, await buildAppConfig(), 'App config fetched successfully');
});
