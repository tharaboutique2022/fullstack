import type { Prisma } from '@prisma/client';
import { AppError } from '../../errors/AppError';
import { MAX_PRODUCT_IMAGES } from '../catalog/catalog.validation';
import { markAssetsAttached } from '../media/media.service';

export type GalleryInput = Array<{ mediaId?: string; url?: string }>;

/** Turns gallery input into ordered { mediaId, url } rows. Uploaded images are resolved by id: the URL always comes from our database. */
export async function resolveGallery(tx: Pick<Prisma.TransactionClient, 'mediaAsset'>, items: GalleryInput) {
  if (items.length > MAX_PRODUCT_IMAGES) throw AppError.badRequest(`A product can have at most ${MAX_PRODUCT_IMAGES} images`);

  const ids = items.map((i) => i.mediaId).filter((id): id is string => Boolean(id));
  const assets = ids.length
    ? await tx.mediaAsset.findMany({ where: { id: { in: ids }, deletedAt: null, purpose: { in: ['product', 'variant'] } } })
    : [];
  const byId = new Map(assets.map((a) => [a.id, a]));

  const seen = new Set<string>();
  return items.map((item) => {
    let row: { mediaId: string | null; url: string };
    if (item.mediaId) {
      const asset = byId.get(item.mediaId);
      if (!asset) throw AppError.badRequest('One of the images was not found. Upload it again.');
      row = { mediaId: asset.id, url: asset.url };
    } else {
      row = { mediaId: null, url: item.url! };
    }
    if (seen.has(row.url)) throw AppError.badRequest('The same image is listed twice');
    seen.add(row.url);
    return row;
  });
}

/** Replaces the gallery, keeps Product.imageUrl equal to the first image, and marks uploaded assets attached. */
export async function writeGallery(tx: Prisma.TransactionClient, productId: string, items: GalleryInput) {
  // Serialise concurrent saves of the same product (no duplicate gallery rows).
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
  const rows = await resolveGallery(tx, items);
  // Lock the uploaded images until this transaction commits. The cleanup job claims an image with an UPDATE, which
  // waits for this lock and then sees the new reference, so a just-attached image can never be deleted under us.
  const mediaIds = rows.map((r) => r.mediaId).filter((id): id is string => Boolean(id));
  if (mediaIds.length) {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM media_assets WHERE id = ANY(${mediaIds}::text[]) AND deleted_at IS NULL FOR UPDATE`;
    if (locked.length !== new Set(mediaIds).size) throw AppError.badRequest('One of the images was removed. Upload it again.');
  }
  await tx.productImage.deleteMany({ where: { productId } });
  if (rows.length) {
    await tx.productImage.createMany({
      data: rows.map((row, index) => ({ productId, mediaId: row.mediaId, url: row.url, sortOrder: index })),
    });
  }
  await tx.product.update({ where: { id: productId }, data: { imageUrl: rows[0]?.url ?? null } });
  await markAssetsAttached(rows.map((r) => r.url), tx);
}

/** Legacy path: the caller set only imageUrl. The cover (first gallery row) follows it. */
export async function syncCoverToGallery(tx: Prisma.TransactionClient, productId: string, imageUrl: string | null) {
  const current = await tx.productImage.findMany({ where: { productId }, orderBy: { sortOrder: 'asc' } });
  const rest = current.slice(1).filter((row) => row.url !== imageUrl);
  // Keep the link to the uploaded asset when the cover is an image we stored.
  const cover = imageUrl ? (await tx.mediaAsset.findFirst({ where: { url: imageUrl, deletedAt: null }, select: { id: true } }))?.id : undefined;
  const next: GalleryInput = [...(imageUrl ? [cover ? { mediaId: cover } : { url: imageUrl }] : []), ...rest.map((r) => (r.mediaId ? { mediaId: r.mediaId } : { url: r.url }))];
  await writeGallery(tx, productId, next);
}
