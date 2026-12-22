import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { listPublicBanners } from '../src/modules/banners/banner.service';
import { createProduct, createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

const body = (title: string, extra: object = {}) => ({
  title,
  imageUrl: 'https://images.test/banner.jpg',
  linkType: 'none',
  isActive: true,
  ...extra,
});

describe('banners', () => {
  it('shows only active banners inside their India-time dates, in the chosen order', async () => {
    const manager = await createUser('manager');
    const add = async (title: string, extra: object = {}) =>
      (await request(app).post('/api/admin/banners').set(manager.auth).send(body(title, extra))).body.data.id as string;
    const a = await add('a');
    const b = await add('b', { startDate: '2026-03-10', endDate: '2026-03-10' });
    await add('off', { isActive: false });
    await add('later', { startDate: '2999-01-01' });

    const titles = async (at: string) => (await listPublicBanners(new Date(at))).map((x) => x.title);
    expect(await titles('2026-03-09T18:29:00Z')).toEqual(['a']);
    expect(await titles('2026-03-09T18:30:00Z')).toEqual(['a', 'b']);
    expect(await titles('2026-03-10T18:30:00Z')).toEqual(['a']);

    await request(app).put('/api/admin/banners/order').set(manager.auth).send({ ids: [b, a] }).expect(200);
    expect(await titles('2026-03-10T06:00:00Z')).toEqual(['b', 'a']);

    const res = await request(app).get('/api/banners');
    expect(res.status).toBe(200);
    expect(res.body.data.map((x: { title: string }) => x.title)).toEqual(['a']);
  });

  it('checks link targets and dates', async () => {
    const owner = await createUser('owner');
    const post = (extra: object) => request(app).post('/api/admin/banners').set(owner.auth).send(body('x', extra));
    const product = await createProduct();
    expect((await post({ linkType: 'product', linkValue: product.id })).status).toBe(201);
    expect((await post({ linkType: 'product', linkValue: 'nope' })).status).toBe(400);
    expect((await post({ startDate: '2026-03-10', endDate: '2026-03-01' })).status).toBe(400);
    expect((await post({ imageUrl: 'javascript:alert(1)' })).status).toBe(400);
  });

  it('only owner and manager can edit', async () => {
    for (const role of ['staff', 'user'] as const) {
      const who = await createUser(role);
      expect((await request(app).post('/api/admin/banners').set(who.auth).send(body('x'))).status).toBe(403);
    }
  });
});
