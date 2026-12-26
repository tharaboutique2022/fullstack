import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { DeleteObjectsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { imageUrlFor, r2ObjectNames } from '@ecomm/shared';
import { R2Storage, type R2Client } from '../src/services/storage/r2.storage';

const config = {
  accountId: '0123456789abcdef0123456789abcdef',
  accessKeyId: 'r2-access-key-id',
  secretAccessKey: 'r2-secret-access-key-value',
  bucket: 'thara-images',
  publicBaseUrl: 'https://images.example-shop.in',
  folder: 'thara',
};

type Sent = { command: PutObjectCommand | DeleteObjectsCommand };

/** A fake S3 client: remembers every command and never touches the network. */
function fakeClient(handler?: (command: PutObjectCommand | DeleteObjectsCommand, n: number) => unknown) {
  const sent: Sent[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const client: R2Client = {
    async send(command) {
      sent.push({ command });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return handler ? handler(command, sent.length) : {};
      } finally {
        inFlight -= 1;
      }
    },
  };
  return {
    client,
    sent,
    maxInFlight: () => maxInFlight,
    puts: () => sent.filter((s) => s.command instanceof PutObjectCommand).map((s) => (s.command as PutObjectCommand).input),
    deletes: () => sent.filter((s) => s.command instanceof DeleteObjectsCommand).map((s) => (s.command as DeleteObjectsCommand).input),
  };
}

async function jpeg(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 100, b: 150 } } })
    .jpeg()
    .toBuffer();
}

const uploadInput = (buffer: Buffer, width: number, height: number) => ({
  buffer,
  mimeType: 'image/jpeg',
  folder: 'product',
  width,
  height,
});

describe('R2Storage.upload', () => {
  it('stores the original plus thumb, card and detail copies, the original last', async () => {
    const fake = fakeClient();
    const storage = new R2Storage(config, fake.client);
    const source = await jpeg(2000, 1500);

    const stored = await storage.upload(uploadInput(source, 2000, 1500));

    const puts = fake.puts();
    expect(puts).toHaveLength(4);
    expect(puts.every((p) => p.Bucket === 'thara-images')).toBe(true);
    const keys = puts.map((p) => p.Key as string);

    // The last object written is the original, and it is the one the database records.
    expect(keys[3]).toBe(stored.publicId);
    expect(stored.publicId).toMatch(/^thara\/product\/[0-9a-f-]{36}-full\.jpg$/);
    expect(stored.url).toBe(`https://images.example-shop.in/${stored.publicId}`);
    expect(stored).toMatchObject({ width: 2000, height: 1500, bytes: source.length });
    // The names are exactly the ones imageUrlFor points to.
    expect(keys.slice(0, 3)).toEqual([
      expect.stringMatching(/-thumb\.webp$/),
      expect.stringMatching(/-card\.webp$/),
      expect.stringMatching(/-detail\.webp$/),
    ]);
    expect(keys.slice().sort()).toEqual(r2ObjectNames(stored.publicId).sort());
    expect(imageUrlFor(stored.url, 'card')).toBe(`https://images.example-shop.in/${keys[1]}`);

    expect(puts[3].ContentType).toBe('image/jpeg');
    expect(puts[3].Body).toBe(source);
    for (const copy of puts.slice(0, 3)) {
      expect(copy.ContentType).toBe('image/webp');
      expect(copy.CacheControl).toBe('public, max-age=31536000, immutable');
    }
  });

  it('makes a 200x200 crop, a 600 px card and a 1200 px detail copy', async () => {
    const fake = fakeClient();
    await new R2Storage(config, fake.client).upload(uploadInput(await jpeg(2000, 1500), 2000, 1500));

    const [thumb, card, detail] = await Promise.all(
      fake.puts().slice(0, 3).map((p) => sharp(p.Body as Buffer).metadata())
    );
    expect([thumb.format, thumb.width, thumb.height]).toEqual(['webp', 200, 200]);
    expect([card.format, card.width, card.height]).toEqual(['webp', 600, 450]);
    expect([detail.format, detail.width, detail.height]).toEqual(['webp', 1200, 900]);
  });

  it('never enlarges the card and detail copies of a small image', async () => {
    const fake = fakeClient();
    await new R2Storage(config, fake.client).upload(uploadInput(await jpeg(400, 300), 400, 300));

    const [, card, detail] = await Promise.all(fake.puts().slice(0, 3).map((p) => sharp(p.Body as Buffer).metadata()));
    expect([card.width, card.height]).toEqual([400, 300]);
    expect([detail.width, detail.height]).toEqual([400, 300]);
  });

  it('sends one object at a time so a small server keeps its memory low', async () => {
    const fake = fakeClient();
    await new R2Storage(config, fake.client).upload(uploadInput(await jpeg(1200, 900), 1200, 900));
    expect(fake.maxInFlight()).toBe(1);
  });

  it('keeps the folder setting and leaves out empty folders and stray slashes', async () => {
    const fake = fakeClient();
    const storage = new R2Storage({ ...config, folder: '/shop/images/' }, fake.client);
    const stored = await storage.upload(uploadInput(await jpeg(100, 100), 100, 100));
    expect(stored.publicId.startsWith('shop/images/product/')).toBe(true);
    expect(stored.url.startsWith('https://images.example-shop.in/shop/images/product/')).toBe(true);
  });

  it('refuses an unsupported type before sending anything', async () => {
    const fake = fakeClient();
    await expect(
      new R2Storage(config, fake.client).upload({ ...uploadInput(Buffer.from('x'), 1, 1), mimeType: 'image/gif' })
    ).rejects.toThrow('Unsupported image type');
    expect(fake.sent).toHaveLength(0);
  });

  it('removes what it already wrote when a later step fails, and reports no request details', async () => {
    const secretDetail = 'Authorization: AWS4-HMAC-SHA256 Credential=r2-access-key-id';
    const fake = fakeClient((command, n) => {
      if (command instanceof PutObjectCommand && n === 3) {
        throw Object.assign(new Error(secretDetail), { name: 'InternalError' });
      }
      return {};
    });
    const storage = new R2Storage(config, fake.client);

    const failure = await storage.upload(uploadInput(await jpeg(800, 600), 800, 600)).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('R2 upload failed (InternalError)');
    expect((failure as Error).message).not.toContain('r2-access-key-id');

    // The two copies that were written are deleted again, together with the keys that were never written.
    const deletes = fake.deletes();
    expect(deletes).toHaveLength(1);
    const written = fake.puts().slice(0, 2).map((p) => p.Key);
    const removed = (deletes[0].Delete?.Objects ?? []).map((o) => o.Key);
    for (const key of written) expect(removed).toContain(key);
  });
});

describe('R2Storage.delete', () => {
  const original = 'thara/product/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b-full.jpg';

  it('deletes the original and all three copies in one request', async () => {
    const fake = fakeClient();
    await new R2Storage(config, fake.client).delete(original);

    expect(fake.sent).toHaveLength(1);
    const [input] = fake.deletes();
    expect(input.Bucket).toBe('thara-images');
    expect((input.Delete?.Objects ?? []).map((o) => o.Key).sort()).toEqual(
      [
        original,
        'thara/product/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b-thumb.webp',
        'thara/product/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b-card.webp',
        'thara/product/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b-detail.webp',
      ].sort()
    );
  });

  it('deletes only the named object when it is not one of our originals', async () => {
    const fake = fakeClient();
    await new R2Storage(config, fake.client).delete('thara/product/older-upload.jpg');
    expect((fake.deletes()[0].Delete?.Objects ?? []).map((o) => o.Key)).toEqual(['thara/product/older-upload.jpg']);
  });

  it('does not fail when the image is already gone', async () => {
    const missingInResult = fakeClient(() => ({ Errors: [{ Key: original, Code: 'NoSuchKey' }] }));
    await expect(new R2Storage(config, missingInResult.client).delete(original)).resolves.toBeUndefined();

    const missingAsError = fakeClient(() => {
      throw Object.assign(new Error('gone'), { name: 'NoSuchKey' });
    });
    await expect(new R2Storage(config, missingAsError.client).delete(original)).resolves.toBeUndefined();
  });

  it('still reports real failures, without request details', async () => {
    const denied = fakeClient(() => ({ Errors: [{ Key: original, Code: 'AccessDenied' }] }));
    await expect(new R2Storage(config, denied.client).delete(original)).rejects.toThrow('R2 delete failed (AccessDenied)');

    const broken = fakeClient(() => {
      throw Object.assign(new Error('Credential=r2-access-key-id'), { name: 'TimeoutError' });
    });
    const failure = await new R2Storage(config, broken.client).delete(original).catch((e: Error) => e);
    expect((failure as Error).message).toBe('R2 delete failed (TimeoutError)');
  });

  it('ignores an empty or absolute key instead of sending a request', async () => {
    const fake = fakeClient();
    const storage = new R2Storage(config, fake.client);
    await storage.delete('');
    await storage.delete('/etc/passwd');
    expect(fake.sent).toHaveLength(0);
  });
});

describe('R2Storage construction', () => {
  it('works with the real S3 client class without opening a connection', () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(() => new R2Storage(config)).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('reports its name', () => {
    expect(new R2Storage(config, fakeClient().client).name).toBe('r2');
  });
});
