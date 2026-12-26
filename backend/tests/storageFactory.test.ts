import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakeEnv = vi.hoisted(() => ({
  isProduction: false,
  appPublicUrl: 'http://localhost:4000',
  storage: {
    provider: 'local' as 'local' | 'cloudinary' | 'r2',
    cloudinary: { cloudName: 'demo', apiKey: 'k', apiSecret: 's', folder: 'thara' },
    r2: {
      accountId: '0123456789abcdef0123456789abcdef',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      bucket: 'thara-images',
      publicBaseUrl: 'https://images.example-shop.in',
      folder: 'thara',
    },
  },
}));
vi.mock('../src/config/env', () => ({ env: fakeEnv }));

import { getStorage, setStorageForTests } from '../src/services/storage';

beforeEach(() => {
  setStorageForTests(null);
  fakeEnv.isProduction = false;
});

describe('getStorage', () => {
  it('creates the provider named by STORAGE_PROVIDER', () => {
    fakeEnv.storage.provider = 'r2';
    expect(getStorage().name).toBe('r2');
    setStorageForTests(null);
    fakeEnv.storage.provider = 'cloudinary';
    expect(getStorage().name).toBe('cloudinary');
    setStorageForTests(null);
    fakeEnv.storage.provider = 'local';
    expect(getStorage().name).toBe('local');
  });

  it('reuses the same provider after the first call', () => {
    fakeEnv.storage.provider = 'r2';
    expect(getStorage()).toBe(getStorage());
  });

  it('allows r2 and cloudinary in production but never local', () => {
    fakeEnv.isProduction = true;
    fakeEnv.storage.provider = 'r2';
    expect(getStorage().name).toBe('r2');
    setStorageForTests(null);
    fakeEnv.storage.provider = 'cloudinary';
    expect(getStorage().name).toBe('cloudinary');
    setStorageForTests(null);
    fakeEnv.storage.provider = 'local';
    expect(() => getStorage()).toThrow('not allowed in production');
  });
});
