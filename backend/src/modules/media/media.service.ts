import type { MediaPurpose } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { AppError } from '../../errors/AppError';
import { logger } from '../../utils/logger';
import { getStorage } from '../../services/storage';
import { processImage } from './media.image';

export const ADMIN_MAX_BYTES = 5 * 1024 * 1024;
export const CUSTOMER_MAX_BYTES = 3 * 1024 * 1024;
export const CUSTOMER_PURPOSES: MediaPurpose[] = ['review', 'return'];

export function serializeMedia(asset: { id: string; url: string; width: number; height: number; bytes: number; purpose: MediaPurpose }) {
  return { id: asset.id, url: asset.url, width: asset.width, height: asset.height, bytes: asset.bytes, purpose: asset.purpose };
}

/** Validates, processes, stores and records one uploaded image. */
export async function uploadImage(params: { userId: string; file: Buffer; purpose: MediaPurpose }) {
  const image = await processImage(params.file);
  const storage = getStorage();

  let stored;
  try {
    stored = await storage.upload({
      buffer: image.buffer,
      mimeType: image.mimeType,
      folder: params.purpose,
      width: image.width,
      height: image.height,
    });
  } catch (error) {
    logger.error('Image storage upload failed', { message: error instanceof Error ? error.message : String(error) });
    throw new AppError('Could not store the image. Please try again.', 502, 'INTERNAL_ERROR');
  }

  try {
    return await prisma.mediaAsset.create({
      data: {
        url: stored.url,
        publicId: stored.publicId,
        width: stored.width,
        height: stored.height,
        bytes: stored.bytes,
        mimeType: image.mimeType,
        purpose: params.purpose,
        uploadedBy: params.userId,
      },
    });
  } catch (error) {
    // The file is stored but we could not record it: remove it so it does not become an untracked orphan.
    await storage.delete(stored.publicId).catch(() => undefined);
    throw error;
  }
}

/**
 * Marks the uploaded assets behind these URLs as attached (a saved record references them). URLs that are not
 * ours (manual entries, seed data) match nothing and are ignored. Safe to call repeatedly.
 */
export async function markAssetsAttached(
  urls: Array<string | null | undefined>,
  db: Pick<typeof prisma, 'mediaAsset'> = prisma
): Promise<void> {
  const list = [...new Set(urls.filter((u): u is string => Boolean(u)))];
  if (!list.length) return;
  await db.mediaAsset.updateMany({
    where: { url: { in: list }, deletedAt: null, attachedAt: null },
    data: { attachedAt: new Date() },
  });
  // A previously unreferenced asset that is used again must not be deleted by the cleanup job.
  await db.mediaAsset.updateMany({
    where: { url: { in: list }, deletedAt: null, unreferencedAt: { not: null } },
    data: { unreferencedAt: null },
  });
}
