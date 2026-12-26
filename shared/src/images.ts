export type ImageSize = 'thumb' | 'card' | 'detail';

/** Cloudinary transformation per size (fill-crop squares for thumbnails, width-limited for the rest). */
const TRANSFORMS: Record<ImageSize, string> = {
  thumb: 'c_fill,w_200,h_200,q_auto,f_auto',
  card: 'c_limit,w_600,q_auto,f_auto',
  detail: 'c_limit,w_1200,q_auto,f_auto',
};

const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;

/**
 * Cloudflare R2 cannot resize, so the backend stores the sized copies at upload time next to the original:
 *   <folder>/<purpose>/<uuid>-full.<jpg|png|webp>   the original (this is the URL saved in the database)
 *   <folder>/<purpose>/<uuid>-thumb.webp, -card.webp, -detail.webp
 * Only a name that ends in a full UUID followed by "-full" and an image extension is treated as an R2 original,
 * so seed data, local uploads and Cloudinary links are never rewritten.
 */
const R2_ORIGINAL = /^((?:[^?#]*\/)?)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-full\.(?:jpg|png|webp)$/;

/** Name (or URL) of the sized copy of an R2 original, or null when the value is not an R2 original. */
export function r2VariantOf(original: string, size: ImageSize): string | null {
  const match = R2_ORIGINAL.exec(original);
  return match ? `${match[1]}${match[2]}-${size}.webp` : null;
}

/** Every object that belongs to one R2 upload: the original first, then thumb, card and detail. */
export function r2ObjectNames(original: string): string[] {
  const variants = (['thumb', 'card', 'detail'] as const).map((size) => r2VariantOf(original, size));
  return variants.every((v): v is string => v !== null) ? [original, ...variants] : [original];
}

/**
 * Sized version of an image URL. Cloudinary URLs get a transformation inserted, R2 originals point at the copy
 * made at upload time; any other URL (existing seed data, manually entered links, local development uploads)
 * is returned unchanged.
 */
export function imageUrlFor(url: string | null | undefined, size: ImageSize): string | null {
  if (!url) return null;
  const match = CLOUDINARY_UPLOAD.exec(url);
  if (!match) {
    if (/^https?:\/\//.test(url)) return r2VariantOf(url, size) ?? url;
    return url;
  }
  const rest = match[2];
  // Already transformed (the first path segment is a comma-separated list of transformation parameters).
  if (/^[a-z]{1,3}_[^/]*(,[a-z]{1,3}_[^/]*)*\//.test(rest) && !/^v\d+\//.test(rest)) return url;
  return `${match[1]}${TRANSFORMS[size]}/${rest}`;
}
