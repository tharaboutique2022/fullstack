import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { detectImageType } from '../src/modules/media/media.image';
import { cleanupMedia } from '../src/services/mediaCleanup.service';
import { setStorageForTests, type StorageProvider, type UploadInput } from '../src/services/storage';
import { createProduct, createUser, resetDb } from './helpers/db';

class FakeStorage implements StorageProvider {
  readonly name = 'local' as const;
  uploads: UploadInput[] = [];
  deleted: string[] = [];
  failUpload = false;
  failDelete = false;
  private n = 0;
  async upload(input: UploadInput) {
    if (this.failUpload) throw new Error('storage down');
    this.uploads.push(input);
    const id = `${input.folder}/img-${++this.n}`;
    return { url: `https://cdn.test/${id}.jpg`, publicId: id, width: input.width, height: input.height, bytes: input.buffer.length };
  }
  async delete(publicId: string) {
    if (this.failDelete) throw new Error('storage down');
    this.deleted.push(publicId);
  }
}

let storage: FakeStorage;
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  storage = new FakeStorage();
  setStorageForTests(storage);
});
afterAll(async () => {
  setStorageForTests(null);
  await prisma.$disconnect();
});

const jpeg = (w = 200, h = 100) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#cc3366' } }).jpeg().toBuffer();
const png = () => sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } }).png().toBuffer();
const webp = () => sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).webp().toBuffer();

const upload = (path: string, auth: object, file: Buffer, purpose: string, filename = 'photo.jpg', contentType = 'image/jpeg') =>
  request(app).post(path).set(auth).field('purpose', purpose).attach('file', file, { filename, contentType });

describe('POST /api/admin/media', () => {
  it('stores a valid image and records it', async () => {
    const admin = await createUser('admin');
    const res = await upload('/api/admin/media', admin.auth, await jpeg(), 'product');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ purpose: 'product', width: 200, height: 100 });
    const asset = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(asset.uploadedBy).toBe(admin.user.id);
    expect(asset.attachedAt).toBeNull();
    expect(storage.uploads).toHaveLength(1);
  });

  it('accepts PNG and WebP', async () => {
    const admin = await createUser('admin');
    expect((await upload('/api/admin/media', admin.auth, await png(), 'product', 'a.png', 'image/png')).status).toBe(201);
    expect((await upload('/api/admin/media', admin.auth, await webp(), 'product', 'a.webp', 'image/webp')).status).toBe(201);
  });

  it('resizes to at most 2000 px and never enlarges', async () => {
    const admin = await createUser('admin');
    const big = await upload('/api/admin/media', admin.auth, await jpeg(3000, 1500), 'product');
    expect(big.body.data.width).toBe(2000);
    expect(big.body.data.height).toBe(1000);
    const small = await upload('/api/admin/media', admin.auth, await jpeg(300, 300), 'product');
    expect(small.body.data.width).toBe(300);
  });

  it('strips EXIF/location metadata and applies orientation', async () => {
    const admin = await createUser('admin');
    const withExif = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#123456' } })
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret-owner' } } })
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const res = await upload('/api/admin/media', admin.auth, withExif, 'product');
    expect(res.status).toBe(201);
    const sent = storage.uploads[0].buffer;
    const meta = await sharp(sent).metadata();
    expect(meta.exif).toBeUndefined();
    expect(sent.includes(Buffer.from('secret-owner'))).toBe(false);
    // orientation 6 rotates a 200x100 picture to 100x200
    expect([meta.width, meta.height]).toEqual([100, 200]);
  });

  it('rejects a non-image renamed to .jpg (and a spoofed content type)', async () => {
    const admin = await createUser('admin');
    const text = Buffer.from('<?php echo "not an image"; ?>');
    const res = await upload('/api/admin/media', admin.auth, text, 'product', 'evil.jpg', 'image/jpeg');
    expect(res.status).toBe(400);
    const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40)]);
    expect((await upload('/api/admin/media', admin.auth, gif, 'product', 'x.png', 'image/png')).status).toBe(400);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect((await upload('/api/admin/media', admin.auth, svg, 'product', 'x.jpg', 'image/jpeg')).status).toBe(400);
    expect(storage.uploads).toHaveLength(0);
    expect(await prisma.mediaAsset.count()).toBe(0);
  });

  it('rejects a truncated image with magic bytes only', async () => {
    const admin = await createUser('admin');
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(50)]);
    expect((await upload('/api/admin/media', admin.auth, fake, 'product')).status).toBe(400);
    expect(storage.uploads).toHaveLength(0);
  });

  it('rejects files over 5 MB', async () => {
    const admin = await createUser('admin');
    const res = await upload('/api/admin/media', admin.auth, Buffer.alloc(5 * 1024 * 1024 + 10, 1), 'product');
    expect(res.status).toBe(413);
    expect(storage.uploads).toHaveLength(0);
  });

  it('requires a file and a valid purpose', async () => {
    const admin = await createUser('admin');
    expect((await request(app).post('/api/admin/media').set(admin.auth).field('purpose', 'product')).status).toBe(400);
    expect((await upload('/api/admin/media', admin.auth, await jpeg(), 'nonsense')).status).toBe(400);
  });

  it('is closed to customers and anonymous callers', async () => {
    const user = await createUser('user');
    expect((await upload('/api/admin/media', user.auth, await jpeg(), 'product')).status).toBe(403);
    expect((await upload('/api/admin/media', {}, await jpeg(), 'product')).status).toBe(401);
    expect(storage.uploads).toHaveLength(0);
  });

  it('returns a clean error and stores no record when storage fails', async () => {
    const admin = await createUser('admin');
    storage.failUpload = true;
    const res = await upload('/api/admin/media', admin.auth, await jpeg(), 'product');
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain('storage down');
    expect(await prisma.mediaAsset.count()).toBe(0);
  });
});

describe('POST /api/media (customers)', () => {
  it('accepts review and return photos only', async () => {
    const user = await createUser('user');
    expect((await upload('/api/media', user.auth, await jpeg(), 'review')).status).toBe(201);
    expect((await upload('/api/media', user.auth, await jpeg(), 'return')).status).toBe(201);
    expect((await upload('/api/media', user.auth, await jpeg(), 'product')).status).toBe(403);
    expect((await upload('/api/media', {}, await jpeg(), 'review')).status).toBe(401);
  });

  it('rejects files over 3 MB', async () => {
    const user = await createUser('user');
    const res = await upload('/api/media', user.auth, Buffer.alloc(3 * 1024 * 1024 + 10, 1), 'review');
    expect(res.status).toBe(413);
  });

  it('allows 20 uploads per hour per user, then 429, without affecting other users', async () => {
    const user = await createUser('user');
    const other = await createUser('user');
    const file = await jpeg(20, 20);
    for (let i = 0; i < 20; i++) {
      expect((await upload('/api/media', user.auth, file, 'review')).status).toBe(201);
    }
    const blocked = await upload('/api/media', user.auth, file, 'review');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect((await upload('/api/media', other.auth, file, 'review')).status).toBe(201);
  }, 60_000);
});

describe('image type detection', () => {
  it('recognises only JPEG, PNG and WebP by their first bytes', async () => {
    expect(detectImageType(await jpeg())).toBe('image/jpeg');
    expect(detectImageType(await png())).toBe('image/png');
    expect(detectImageType(await webp())).toBe('image/webp');
    expect(detectImageType(Buffer.from('GIF89a......'))).toBeNull();
    expect(detectImageType(Buffer.from('RIFF....WAVE'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

async function uploadAsset(adminAuth: object, purpose = 'product') {
  const res = await upload('/api/admin/media', adminAuth, await jpeg(), purpose);
  return res.body.data as { id: string; url: string };
}

describe('product gallery', () => {
  const body = (categoryId: string, extra: object) => ({ categoryId, name: 'Silk Saree', price: 999, stockQuantity: 5, ...extra });

  it('keeps the cover equal to the first image, supports reorder and marks assets attached', async () => {
    const admin = await createUser('admin');
    const cat = await prisma.productCategory.create({ data: { name: 'C', slug: 'c' } });
    const [a, b, c] = [await uploadAsset(admin.auth), await uploadAsset(admin.auth), await uploadAsset(admin.auth)];

    const created = await request(app)
      .post('/api/admin/products')
      .set(admin.auth)
      .send(body(cat.id, { images: [{ mediaId: a.id }, { mediaId: b.id }, { mediaId: c.id }] }));
    expect(created.status).toBe(201);
    expect(created.body.data.imageUrl).toBe(a.url);
    expect(created.body.data.images.map((i: { url: string }) => i.url)).toEqual([a.url, b.url, c.url]);
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id } })).attachedAt).not.toBeNull();

    const id = created.body.data.id;
    const reordered = await request(app)
      .put(`/api/admin/products/${id}`)
      .set(admin.auth)
      .send({ images: [{ mediaId: c.id }, { mediaId: a.id }] });
    expect(reordered.status).toBe(200);
    expect(reordered.body.data.imageUrl).toBe(c.url);
    expect(reordered.body.data.images.map((i: { url: string }) => i.url)).toEqual([c.url, a.url]);

    const cleared = await request(app).put(`/api/admin/products/${id}`).set(admin.auth).send({ images: [] });
    expect(cleared.body.data.imageUrl).toBeNull();
    expect(cleared.body.data.images).toEqual([]);
  });

  it('allows at most 8 images', async () => {
    const admin = await createUser('admin');
    const cat = await prisma.productCategory.create({ data: { name: 'C', slug: 'c' } });
    const images = Array.from({ length: 9 }, (_, i) => ({ url: `https://example.com/${i}.jpg` }));
    const res = await request(app).post('/api/admin/products').set(admin.auth).send(body(cat.id, { images }));
    expect(res.status).toBe(400);
    expect(await prisma.product.count()).toBe(0);
    const eight = await request(app).post('/api/admin/products').set(admin.auth).send(body(cat.id, { images: images.slice(0, 8) }));
    expect(eight.status).toBe(201);
  });

  it('rejects unknown media ids, duplicates and deleted assets (the URL always comes from our database)', async () => {
    const admin = await createUser('admin');
    const cat = await prisma.productCategory.create({ data: { name: 'C', slug: 'c' } });
    const a = await uploadAsset(admin.auth);
    const unknown = await request(app).post('/api/admin/products').set(admin.auth)
      .send(body(cat.id, { images: [{ mediaId: '3f2b8a52-1c4e-4c6d-9a77-0b6f3e2a1d10' }] }));
    expect(unknown.status).toBe(400);
    const dup = await request(app).post('/api/admin/products').set(admin.auth)
      .send(body(cat.id, { images: [{ mediaId: a.id }, { mediaId: a.id }] }));
    expect(dup.status).toBe(400);
    const both = await request(app).post('/api/admin/products').set(admin.auth)
      .send(body(cat.id, { images: [{ mediaId: a.id, url: 'https://evil.example/x.jpg' }] }));
    expect(both.status).toBe(400);
    await prisma.mediaAsset.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
    const gone = await request(app).post('/api/admin/products').set(admin.auth).send(body(cat.id, { images: [{ mediaId: a.id }] }));
    expect(gone.status).toBe(400);
  });

  it('rejects a review photo used as a product image', async () => {
    const admin = await createUser('admin');
    const user = await createUser('user');
    const cat = await prisma.productCategory.create({ data: { name: 'C', slug: 'c' } });
    const photo = (await upload('/api/media', user.auth, await jpeg(), 'review')).body.data;
    const res = await request(app).post('/api/admin/products').set(admin.auth).send(body(cat.id, { images: [{ mediaId: photo.id }] }));
    expect(res.status).toBe(400);
  });

  it('keeps manual image URLs working and mirrors imageUrl into the gallery', async () => {
    const admin = await createUser('admin');
    const cat = await prisma.productCategory.create({ data: { name: 'C', slug: 'c' } });
    const res = await request(app).post('/api/admin/products').set(admin.auth)
      .send(body(cat.id, { imageUrl: 'https://example.com/old.jpg' }));
    expect(res.status).toBe(201);
    expect(res.body.data.images.map((i: { url: string }) => i.url)).toEqual(['https://example.com/old.jpg']);
    const changed = await request(app).put(`/api/admin/products/${res.body.data.id}`).set(admin.auth)
      .send({ imageUrl: 'https://example.com/new.jpg' });
    expect(changed.body.data.images.map((i: { url: string }) => i.url)).toEqual(['https://example.com/new.jpg']);
  });

  it('marks assets used as category images as attached', async () => {
    const admin = await createUser('admin');
    const a = await uploadAsset(admin.auth, 'category');
    const res = await request(app).post('/api/admin/product-categories').set(admin.auth).send({ name: 'Sarees', imageUrl: a.url });
    expect(res.status).toBe(201);
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id } })).attachedAt).not.toBeNull();
  });
});

describe('orphan cleanup job', () => {
  const HOUR = 3600_000;
  const asset = async (userId: string, over: Record<string, unknown> = {}) => {
    const n = Math.random().toString(36).slice(2);
    return prisma.mediaAsset.create({
      data: {
        url: `https://cdn.test/${n}.jpg`, publicId: `p/${n}`, width: 10, height: 10, bytes: 10, mimeType: 'image/jpeg',
        purpose: 'product', uploadedBy: userId, ...over,
      },
    });
  };

  it('deletes assets never attached after 24 hours, keeps newer ones', async () => {
    const { user } = await createUser('admin');
    const old = await asset(user.id, { createdAt: new Date(Date.now() - 25 * HOUR) });
    const fresh = await asset(user.id, { createdAt: new Date(Date.now() - 2 * HOUR) });
    const result = await cleanupMedia();
    expect(result.deleted).toBe(1);
    expect(storage.deleted).toEqual([old.publicId]);
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: old.id } })).deletedAt).not.toBeNull();
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: fresh.id } })).deletedAt).toBeNull();
  });

  it('never deletes an asset that a record still references, even if it was never marked attached', async () => {
    const { user } = await createUser('admin');
    const used = await asset(user.id, { createdAt: new Date(Date.now() - 72 * HOUR) });
    await createProduct(100, { imageUrl: used.url });
    const inGallery = await asset(user.id, { createdAt: new Date(Date.now() - 72 * HOUR) });
    const p = await createProduct(100);
    await prisma.productImage.create({ data: { productId: p.id, mediaId: inGallery.id, url: inGallery.url } });
    const category = await asset(user.id, { createdAt: new Date(Date.now() - 72 * HOUR), purpose: 'category' });
    await prisma.serviceCategory.create({ data: { name: 'Facials', slug: 'facials', imageUrl: category.url } });

    const result = await cleanupMedia();
    expect(result.deleted).toBe(0);
    expect(storage.deleted).toEqual([]);
    for (const a of [used, inGallery, category]) {
      expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id } })).deletedAt).toBeNull();
    }
  });

  it('deletes an attached asset only 24 hours after its record stopped referencing it', async () => {
    const { user } = await createUser('admin');
    const a = await asset(user.id, { createdAt: new Date(Date.now() - 100 * HOUR), attachedAt: new Date(Date.now() - 99 * HOUR) });
    const product = await createProduct(100, { imageUrl: a.url });

    expect((await cleanupMedia()).deleted).toBe(0); // still referenced
    await prisma.product.update({ where: { id: product.id }, data: { imageUrl: null } }); // replaced

    const first = await cleanupMedia();
    expect(first.markedUnreferenced).toBe(1);
    expect(first.deleted).toBe(0); // grace period starts now
    expect(storage.deleted).toEqual([]);

    const later = await cleanupMedia(new Date(Date.now() + 25 * HOUR));
    expect(later.deleted).toBe(1);
    expect(storage.deleted).toEqual([a.publicId]);
  });

  it('un-marks an asset that is used again during the grace period', async () => {
    const { user } = await createUser('admin');
    const a = await asset(user.id, { createdAt: new Date(Date.now() - 100 * HOUR), attachedAt: new Date(Date.now() - 99 * HOUR) });
    await cleanupMedia(); // unreferenced -> marked
    await createProduct(100, { imageUrl: a.url }); // used again
    const result = await cleanupMedia(new Date(Date.now() + 30 * HOUR));
    expect(result.restored).toBe(1);
    expect(result.deleted).toBe(0);
    expect(storage.deleted).toEqual([]);
  });

  it('deletes assets of a deleted record after 24 hours', async () => {
    const { user } = await createUser('admin');
    const a = await asset(user.id, { createdAt: new Date(Date.now() - 100 * HOUR), attachedAt: new Date(Date.now() - 99 * HOUR) });
    const product = await createProduct(100, { imageUrl: a.url });
    await prisma.product.delete({ where: { id: product.id } });
    await cleanupMedia();
    expect((await cleanupMedia(new Date(Date.now() + 25 * HOUR))).deleted).toBe(1);
  });

  it('keeps the database row when storage deletion fails, and retries later', async () => {
    const { user } = await createUser('admin');
    const a = await asset(user.id, { createdAt: new Date(Date.now() - 48 * HOUR) });
    storage.failDelete = true;
    const failed = await cleanupMedia();
    expect(failed.failed).toBe(1);
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id } })).deletedAt).toBeNull();
    storage.failDelete = false;
    expect((await cleanupMedia()).deleted).toBe(1);
  });
});

describe('cleanup reference list', () => {
  it('lists every table column that holds an image URL (add new ones when a table gets image columns)', async () => {
    const { MEDIA_REFERENCE_COLUMNS } = await import('../src/services/mediaCleanup.service');
    const rows = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND (column_name = 'image_url' OR (column_name = 'url' AND table_name <> 'media_assets'))`;
    const actual = rows.map((r) => `${r.table_name}.${r.column_name}`).sort();
    const listed = MEDIA_REFERENCE_COLUMNS.map(([t, c]) => `${t}.${c}`).sort();
    expect(listed).toEqual(actual);
  });
});

describe('cleanup vs attach race', () => {
  it('a save that attaches an old unattached image wins over the cleanup job', async () => {
    const admin = await createUser('admin');
    const cat = await prisma.productCategory.create({ data: { name: 'C', slug: 'c' } });
    const a = await prisma.mediaAsset.create({
      data: { url: 'https://cdn.test/old.jpg', publicId: 'p/old', width: 1, height: 1, bytes: 1, mimeType: 'image/jpeg', purpose: 'product', uploadedBy: admin.user.id, createdAt: new Date(Date.now() - 72 * 3600_000) },
    });
    const [save, clean] = await Promise.all([
      request(app).post('/api/admin/products').set(admin.auth).send({ categoryId: cat.id, name: 'Race', price: 10, images: [{ mediaId: a.id }] }),
      cleanupMedia(),
    ]);
    const asset = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id } });
    if (save.status === 201) {
      // The product references the image, so it must still exist.
      expect(asset.deletedAt).toBeNull();
      expect(storage.deleted).toEqual([]);
    } else {
      // Cleanup claimed it first: the save is refused, never a product pointing at a deleted file.
      expect(save.status).toBe(400);
      expect(clean.deleted).toBe(1);
    }
  });
});
