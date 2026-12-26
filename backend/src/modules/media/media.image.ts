import sharp from 'sharp';
import { AppError } from '../../errors/AppError';

export const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedMime = (typeof ALLOWED_MIME_TYPES)[number];
export const MAX_IMAGE_DIMENSION = 2000;
/** Refuse absurdly large pixel counts before decoding (decompression bombs). */
const MAX_INPUT_PIXELS = 25_000_000;

// Decoding is CPU and memory heavy: at most 3 images are processed at once per process, the rest wait their turn.
sharp.cache(false);
sharp.concurrency(2);
const MAX_PARALLEL = 3;
let active = 0;
const waiting: Array<() => void> = [];
/** Also used by the R2 variant generator so every image decode in the process shares the same limit. */
export async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** Detects the real type from the first bytes. The filename and the client's Content-Type are never trusted. */
export function detectImageType(buffer: Buffer): AllowedMime | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export interface ProcessedImage {
  buffer: Buffer;
  mimeType: AllowedMime;
  width: number;
  height: number;
}

/**
 * Validates and normalises an upload: real type check, orientation applied, resized to at most 2000 px on the long side
 * (never enlarged), and all metadata (EXIF, GPS location) removed by re-encoding.
 */
export async function processImage(input: Buffer): Promise<ProcessedImage> {
  const mimeType = detectImageType(input);
  if (!mimeType) throw AppError.badRequest('Only JPEG, PNG or WebP images are allowed');

  try {
    return await withSlot(() => encode(input, mimeType));
  } catch {
    throw AppError.badRequest('The image file is damaged or too large to process');
  }
}

async function encode(input: Buffer, mimeType: AllowedMime): Promise<ProcessedImage> {
  {
    // rotate() applies the EXIF orientation, so stripping the metadata afterwards does not turn the picture sideways.
    let pipeline = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_IMAGE_DIMENSION, height: MAX_IMAGE_DIMENSION, fit: 'inside', withoutEnlargement: true });
    // sharp drops metadata unless withMetadata() is called.
    pipeline =
      mimeType === 'image/jpeg'
        ? pipeline.jpeg({ quality: 85, mozjpeg: true })
        : mimeType === 'image/png'
          ? pipeline.png({ compressionLevel: 6 })
          : pipeline.webp({ quality: 85 });
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    return { buffer: data, mimeType, width: info.width, height: info.height };
  }
}
