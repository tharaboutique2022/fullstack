import { env } from '../../config/env';
import { CloudinaryStorage } from './cloudinary.storage';
import { LocalStorage } from './local.storage';
import { R2Storage } from './r2.storage';
import type { StorageProvider } from './types';

export type { StorageProvider, StoredImage, UploadInput } from './types';

let current: StorageProvider | null = null;

/** The configured storage provider (created on first use, so tests and scripts that never upload need no credentials). */
export function getStorage(): StorageProvider {
  if (!current) {
    if (env.storage.provider === 'cloudinary') {
      current = new CloudinaryStorage(env.storage.cloudinary);
    } else if (env.storage.provider === 'r2') {
      current = new R2Storage(env.storage.r2);
    } else {
      if (env.isProduction) throw new Error('STORAGE_PROVIDER=local is not allowed in production');
      current = new LocalStorage(env.appPublicUrl);
    }
  }
  return current;
}

/** Test helper: replace (or, with null, reset) the provider. */
export function setStorageForTests(provider: StorageProvider | null): void {
  current = provider;
}
