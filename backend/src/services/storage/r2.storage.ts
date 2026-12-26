import { randomUUID } from 'crypto';
import { DeleteObjectsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { r2ObjectNames, r2VariantOf } from '@ecomm/shared';
import { VARIANT_SIZES, makeVariant } from './r2.variants';
import type { StorageProvider, StoredImage, UploadInput } from './types';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Public https address of the bucket (custom domain or r2.dev), no trailing slash. */
  publicBaseUrl: string;
  folder: string;
}

/** The only part of the S3 client this class needs; tests pass a fake with no network. */
export interface R2Client {
  send(command: PutObjectCommand | DeleteObjectsCommand): Promise<unknown>;
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
// Every key contains a fresh UUID, so a stored object never changes and can be cached for a year.
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function errorName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : 'Error';
}

/**
 * Cloudflare R2 through its S3-compatible API. R2 cannot resize, so an upload stores the original plus the thumb, card
 * and detail copies (see shared/images.ts for the names) and a delete removes all four together.
 */
export class R2Storage implements StorageProvider {
  readonly name = 'r2' as const;
  private readonly client: R2Client;
  private readonly folder: string;

  constructor(
    private readonly config: R2Config,
    client?: R2Client
  ) {
    this.folder = config.folder.replace(/^\/+|\/+$/g, '');
    this.client =
      client ??
      new S3Client({
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        // R2 does not accept the newer default checksum headers; only send them when an operation requires them.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
  }

  private put(key: string, body: Buffer, contentType: string): Promise<unknown> {
    return this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: CACHE_CONTROL,
      })
    );
  }

  async upload(input: UploadInput): Promise<StoredImage> {
    const ext = EXTENSIONS[input.mimeType];
    if (!ext) throw new Error('Unsupported image type');

    const prefix = `${this.folder ? `${this.folder}/` : ''}${input.folder}/${randomUUID()}`;
    const original = `${prefix}-full.${ext}`;
    const written: string[] = [];

    try {
      // One object at a time: only the original and a single resized copy are in memory together.
      for (const size of VARIANT_SIZES) {
        const key = r2VariantOf(original, size);
        if (!key) throw new Error('Could not name the resized copy');
        const copy = await makeVariant(input.buffer, size);
        await this.put(key, copy, 'image/webp');
        written.push(key);
      }
      // The original goes last: the database only learns its name after every copy exists.
      await this.put(original, input.buffer, input.mimeType);
      written.push(original);
    } catch (error) {
      // Do not leave half an upload behind. The SDK error text can include request details: keep only its name.
      const cleanup = [...written, ...r2ObjectNames(original)];
      await this.removeKeys(cleanup).catch((cleanupError) => {
        console.warn(`R2 rollback failed (${errorName(cleanupError)}); up to ${new Set(cleanup).size} objects may be orphaned`);
      });
      throw new Error(`R2 upload failed (${errorName(error)})`);
    }

    return {
      url: `${this.config.publicBaseUrl}/${original}`,
      publicId: original,
      width: input.width,
      height: input.height,
      bytes: input.buffer.length,
    };
  }

  async delete(publicId: string): Promise<void> {
    if (!publicId || publicId.startsWith('/')) return;
    await this.removeKeys(r2ObjectNames(publicId));
  }

  /** Deletes the keys in one request. A key that is already gone is not an error. */
  private async removeKeys(keys: string[]): Promise<void> {
    const unique = [...new Set(keys)];
    let result: { Errors?: Array<{ Code?: string }> } | undefined;
    try {
      result = (await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.config.bucket,
          Delete: { Objects: unique.map((Key) => ({ Key })), Quiet: true },
        })
      )) as typeof result;
    } catch (error) {
      if (['NoSuchKey', 'NotFound'].includes(errorName(error))) return;
      throw new Error(`R2 delete failed (${errorName(error)})`);
    }
    const failed = (result?.Errors ?? []).filter((e) => e.Code !== 'NoSuchKey');
    if (failed.length) {
      throw new Error(`R2 delete failed (${[...new Set(failed.map((e) => e.Code ?? 'unknown'))].join(', ')})`);
    }
  }
}
