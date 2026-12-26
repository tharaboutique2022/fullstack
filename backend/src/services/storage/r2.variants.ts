import sharp from 'sharp';
import type { ImageSize } from '@ecomm/shared';
import { withSlot } from '../../modules/media/media.image';

export const VARIANT_SIZES: readonly ImageSize[] = ['thumb', 'card', 'detail'];
const VARIANT_QUALITY = 80;

/**
 * One sized WebP copy of an upload that media.image already normalised (at most 2000 px, orientation applied,
 * metadata removed). Matches the Cloudinary sizes: thumb is a 200x200 centre crop, card is 600 px wide and detail
 * is 1200 px wide; card and detail are never enlarged.
 *
 * Memory: one copy is built at a time and waits for a slot in the shared image limit, so a small server decodes at
 * most a few images at once however many uploads arrive together.
 */
export function makeVariant(source: Buffer, size: ImageSize): Promise<Buffer> {
  return withSlot(() => {
    const image = sharp(source, { failOn: 'error' });
    const resized =
      size === 'thumb'
        ? image.resize({ width: 200, height: 200, fit: 'cover' })
        : image.resize({ width: size === 'card' ? 600 : 1200, fit: 'inside', withoutEnlargement: true });
    return resized.webp({ quality: VARIANT_QUALITY }).toBuffer();
  });
}
