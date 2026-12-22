import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { reportError } from '../observability/sentry';
import { logger } from '../utils/logger';
import { getStorage } from './storage';

/**
 * Every table column that may hold an uploaded image's URL. An asset referenced by ANY of these is never deleted.
 * Later tasks (review photos, return photos) must add their columns here.
 * Names are constants, never user input.
 */
export const MEDIA_REFERENCE_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = [
  ['products', 'image_url'],
  ['product_images', 'url'],
  ['product_variants', 'image_url'],
  ['product_option_values', 'image_url'],
  ['product_categories', 'image_url'],
  ['service_categories', 'image_url'],
  ['service_providers', 'image_url'],
  ['service_provider_images', 'image_url'],
  ['service_package_images', 'image_url'],
  ['return_request_photos', 'url'],
  ['review_images', 'url'],
  ['banners', 'image_url'],
];

export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

/** Returns the subset of `urls` that some record still references. */
export async function findReferencedUrls(urls: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  if (!urls.length) return found;
  for (const [table, column] of MEDIA_REFERENCE_COLUMNS) {
    const rows = await prisma.$queryRaw<{ url: string }[]>(
      Prisma.sql`SELECT DISTINCT ${Prisma.raw(`"${column}"`)} AS url FROM ${Prisma.raw(`"${table}"`)} WHERE ${Prisma.raw(`"${column}"`)} = ANY(${urls}::text[])`
    );
    for (const row of rows) found.add(row.url);
  }
  return found;
}

export type MediaCleanupResult = { markedUnreferenced: number; restored: number; deleted: number; failed: number };

/**
 * Daily cleanup:
 *  1. attached assets that no record references any more get `unreferencedAt = now` (and are restored if used again);
 *  2. assets never attached for more than 24 hours, or unreferenced for more than 24 hours, are removed from storage.
 * Right before deleting, references are checked again, so an asset still referenced anywhere is never deleted.
 */
export async function cleanupMedia(now: Date = new Date()): Promise<MediaCleanupResult> {
  const result: MediaCleanupResult = { markedUnreferenced: 0, restored: 0, deleted: 0, failed: 0 };
  const cutoff = new Date(now.getTime() - ORPHAN_GRACE_MS);

  // 1. Track references of attached assets.
  const attached = await prisma.mediaAsset.findMany({
    where: { deletedAt: null, attachedAt: { not: null } },
    select: { id: true, url: true, unreferencedAt: true },
  });
  for (let i = 0; i < attached.length; i += 500) {
    const chunk = attached.slice(i, i + 500);
    const referenced = await findReferencedUrls(chunk.map((a) => a.url));
    const toMark = chunk.filter((a) => !referenced.has(a.url) && !a.unreferencedAt).map((a) => a.id);
    const toRestore = chunk.filter((a) => referenced.has(a.url) && a.unreferencedAt).map((a) => a.id);
    if (toMark.length) {
      await prisma.mediaAsset.updateMany({ where: { id: { in: toMark } }, data: { unreferencedAt: now } });
      result.markedUnreferenced += toMark.length;
    }
    if (toRestore.length) {
      await prisma.mediaAsset.updateMany({ where: { id: { in: toRestore } }, data: { unreferencedAt: null } });
      result.restored += toRestore.length;
    }
  }

  // 2. Delete what has been orphaned long enough.
  const candidates = await prisma.mediaAsset.findMany({
    where: {
      deletedAt: null,
      OR: [{ attachedAt: null, createdAt: { lt: cutoff } }, { unreferencedAt: { lt: cutoff } }],
    },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });

  const storage = getStorage();
  for (const asset of candidates) {
    try {
      const referenced = await findReferencedUrls([asset.url]);
      if (referenced.has(asset.url)) {
        // Used by a record that was never marked (for example saved through a path that missed it): keep it.
        await prisma.mediaAsset.update({ where: { id: asset.id }, data: { attachedAt: asset.attachedAt ?? now, unreferencedAt: null } });
        continue;
      }
      // Claim first (this waits for any save that is attaching the image), then re-check references.
      const claimed = await prisma.mediaAsset.updateMany({ where: { id: asset.id, deletedAt: null }, data: { deletedAt: now } });
      if (claimed.count !== 1) continue;
      const stillReferenced = (await findReferencedUrls([asset.url])).has(asset.url);
      if (stillReferenced) {
        await prisma.mediaAsset.update({ where: { id: asset.id }, data: { deletedAt: null, attachedAt: asset.attachedAt ?? now, unreferencedAt: null } });
        continue;
      }
      try {
        await storage.delete(asset.publicId);
      } catch (error) {
        await prisma.mediaAsset.update({ where: { id: asset.id }, data: { deletedAt: null } });
        throw error;
      }
      result.deleted += 1;
    } catch (error) {
      result.failed += 1;
      logger.error('[media-cleanup] could not delete an asset', {
        assetId: asset.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}

let running = false;

/** Starts the daily cleanup (first run one minute after start). Returns a function that stops it. */
export function startMediaCleanupJob(): () => void {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await cleanupMedia();
      if (result.deleted || result.failed) {
        logger.info(`[media-cleanup] deleted ${result.deleted}, failed ${result.failed}`);
      }
    } catch (error) {
      reportError(error, { area: 'media' });
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), 60_000);
  const timer = setInterval(() => void tick(), CHECK_INTERVAL_MS);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
