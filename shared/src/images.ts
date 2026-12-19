export type ImageSize = 'thumb' | 'card' | 'detail';

/** Cloudinary transformation per size (fill-crop squares for thumbnails, width-limited for the rest). */
const TRANSFORMS: Record<ImageSize, string> = {
  thumb: 'c_fill,w_200,h_200,q_auto,f_auto',
  card: 'c_limit,w_600,q_auto,f_auto',
  detail: 'c_limit,w_1200,q_auto,f_auto',
};

const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;

/**
 * Sized version of an image URL. Cloudinary URLs get a transformation inserted; any other URL (existing seed data,
 * manually entered links, local development uploads) is returned unchanged.
 */
export function imageUrlFor(url: string | null | undefined, size: ImageSize): string | null {
  if (!url) return null;
  const match = CLOUDINARY_UPLOAD.exec(url);
  if (!match) return url;
  const rest = match[2];
  // Already transformed (the first path segment is a comma-separated list of transformation parameters).
  if (/^[a-z]{1,3}_[^/]*(,[a-z]{1,3}_[^/]*)*\//.test(rest) && !/^v\d+\//.test(rest)) return url;
  return `${match[1]}${TRANSFORMS[size]}/${rest}`;
}
