import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { createProduct, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const search = (q: string, extra = '') =>
  request(app).get(`/api/products?search=${encodeURIComponent(q)}${extra}`);
const names = (res: request.Response): string[] => res.body.data.items.map((i: { name: string }) => i.name);

async function seed() {
  await createProduct(500, { name: 'Lipstick', slug: 'lipstick' });
  await createProduct(500, { name: 'Lipstick Matte Red', slug: 'lipstick-matte-red' });
  await createProduct(500, { name: 'Red Lipstick Set', slug: 'red-lipstick-set' });
  await createProduct(500, { name: 'Face Cream', slug: 'face-cream', brand: 'Nivea' });
  await createProduct(500, { name: '100% Natural_Oil', slug: 'natural-oil' });
}

describe('product search', () => {
  it('tolerates misspellings', async () => {
    await seed();
    expect(names(await search('lipstik'))).toContain('Lipstick');
    expect(names(await search('nivia'))).toContain('Face Cream');
  });

  it('ranks exact, then prefix, then contains', async () => {
    await seed();
    const res = await search('lipstick');
    expect(names(res).slice(0, 3)).toEqual(['Lipstick', 'Lipstick Matte Red', 'Red Lipstick Set']);
  });

  it('paginates within bounds', async () => {
    await seed();
    const p1 = await search('lipstick', '&limit=2&page=1');
    const p2 = await search('lipstick', '&limit=2&page=2');
    const p9 = await search('lipstick', '&limit=2&page=9');
    expect(names(p1)).toHaveLength(2);
    expect(names(p2)).toHaveLength(1);
    expect(p1.body.data.pagination.total).toBe(3);
    expect(names(p1)).not.toContain(names(p2)[0]);
    expect(names(p9)).toEqual([]);
  });

  it('empty or blank query returns the normal listing', async () => {
    await seed();
    const res = await request(app).get('/api/products?search=%20%20');
    expect(res.status).toBeLessThan(500);
    const all = await request(app).get('/api/products');
    expect(all.body.data.pagination.total).toBe(5);
  });

  it('treats SQL and LIKE special characters literally', async () => {
    await seed();
    expect(names(await search('%'))).toEqual(['100% Natural_Oil']);
    expect(names(await search('_'))).toEqual(['100% Natural_Oil']);
    expect(names(await search("'; DROP TABLE products;--"))).toEqual([]);
    expect(names(await search('100%'))).toContain('100% Natural_Oil');
    expect(await prisma.product.count()).toBe(5);
  });
});
