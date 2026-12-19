import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { StorageProvider, StoredImage, UploadInput } from './types';

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Resolves an upload directory used by the local provider and by the /uploads static route. */
export function localUploadDir(): string {
  return path.resolve(process.cwd(), 'uploads');
}

/** Development only: writes files under backend/uploads and serves them from /uploads. Refused in production. */
export class LocalStorage implements StorageProvider {
  readonly name = 'local' as const;

  constructor(
    private readonly publicBaseUrl: string,
    private readonly dir: string = localUploadDir()
  ) {}

  async upload(input: UploadInput): Promise<StoredImage> {
    const ext = EXTENSIONS[input.mimeType];
    if (!ext) throw new Error('Unsupported image type');
    const publicId = `${input.folder}/${randomUUID()}`;
    const file = path.join(this.dir, `${publicId}.${ext}`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, input.buffer);
    return {
      url: `${this.publicBaseUrl.replace(/\/+$/, '')}/uploads/${publicId}.${ext}`,
      publicId: `${publicId}.${ext}`,
      width: input.width,
      height: input.height,
      bytes: input.buffer.length,
    };
  }

  async delete(publicId: string): Promise<void> {
    const file = path.resolve(this.dir, publicId);
    // publicIds come from our own database, but never let one leave the upload directory.
    if (!file.startsWith(path.resolve(this.dir) + path.sep)) return;
    await fs.rm(file, { force: true });
  }
}
