import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
  dispatchNotification: vi.fn(async () => undefined),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { createBooking, createPaidOrder, createProduct, createUser, resetDb } from './helpers/db';

const DAY = 24 * 3600_000;

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});
afterAll(() => prisma.$disconnect());

async function world(orderStatus: 'delivered' | 'shipped' = 'delivered') {
  const customer = await createUser();
  const other = await createUser();
  const admin = await createUser('admin');
  const product = await createProduct(500);
  const order = await createPaidOrder(customer.user.id, { status: orderStatus, deliveredAt: orderStatus === 'delivered' ? new Date() : null });
  await prisma.orderItem.create({ data: { orderId: order.id, productId: product.id, quantity: 1, priceAtOrder: 500, productName: 'P' } });
  return { customer, other, admin, product, order };
}

const post = (w: Awaited<ReturnType<typeof world>>, body: object = {}) =>
  request(app).post('/api/reviews/products').set(w.customer.auth).send({ productId: w.product.id, orderId: w.order.id, rating: 4, ...body });
const productStats = async (id: string) => {
  const p = await prisma.product.findUniqueOrThrow({ where: { id } });
  return { avg: p.ratingAverage === null ? null : Number(p.ratingAverage), count: p.reviewCount };
};

describe('eligibility', () => {
  it('product reviews need a delivered order', async () => {
    const w = await world('shipped');
    expect((await post(w)).status).toBe(400);
    expect(await prisma.review.count()).toBe(0);
  });

  it('service reviews need a completed booking', async () => {
    const customer = await createUser();
    const confirmed = await createBooking(customer.user.id, { status: 'confirmed' });
    const body = { providerId: confirmed.providerId, bookingId: confirmed.id, rating: 5 };
    expect((await request(app).post('/api/reviews/services').set(customer.auth).send(body)).status).toBe(400);
    await prisma.booking.update({ where: { id: confirmed.id }, data: { status: 'completed' } });
    expect((await request(app).post('/api/reviews/services').set(customer.auth).send(body)).status).toBe(201);
    const provider = await prisma.serviceProvider.findUniqueOrThrow({ where: { id: confirmed.providerId } });
    expect(provider.reviewCount).toBe(1);
    expect(Number(provider.rating)).toBe(5);
  });

  it('allows one review per item', async () => {
    const w = await world();
    expect((await post(w)).status).toBe(201);
    expect((await post(w)).status).toBe(409);
    expect(await prisma.review.count()).toBe(1);
  });

  it('refuses photos the user did not upload for a review', async () => {
    const w = await world();
    const res = await post(w, { photoUrls: ['https://example.com/x.jpg'] });
    expect(res.status).toBe(400);
  });

  it('accepts up to 3 own review photos and refuses a 4th', async () => {
    const w = await world();
    const urls = [1, 2, 3, 4].map((i) => `https://cdn.test/r${i}.jpg`);
    for (const url of urls) {
      await prisma.mediaAsset.create({ data: { url, publicId: url, width: 1, height: 1, bytes: 1, mimeType: 'image/jpeg', purpose: 'review', uploadedBy: w.customer.user.id } });
    }
    expect((await post(w, { photoUrls: urls })).status).toBe(400);
    const ok = await post(w, { photoUrls: urls.slice(0, 3) });
    expect(ok.status).toBe(201);
    expect(ok.body.data.photos).toEqual(urls.slice(0, 3));
  });
});

describe('totals after every action', () => {
  it('create, edit, delete keep the rating and count right', async () => {
    const w = await world();
    const created = await post(w, { rating: 5 });
    expect(await productStats(w.product.id)).toEqual({ avg: 5, count: 1 });

    const w2Order = await createPaidOrder(w.other.user.id, { status: 'delivered', deliveredAt: new Date() });
    await prisma.orderItem.create({ data: { orderId: w2Order.id, productId: w.product.id, quantity: 1, priceAtOrder: 500, productName: 'P' } });
    await request(app).post('/api/reviews/products').set(w.other.auth).send({ productId: w.product.id, orderId: w2Order.id, rating: 2 }).expect(201);
    expect(await productStats(w.product.id)).toEqual({ avg: 3.5, count: 2 });

    await request(app).patch(`/api/reviews/${created.body.data.id}`).set(w.customer.auth).send({ rating: 3 }).expect(200);
    expect(await productStats(w.product.id)).toEqual({ avg: 2.5, count: 2 });

    await request(app).delete(`/api/reviews/${created.body.data.id}`).set(w.customer.auth).expect(200);
    expect(await productStats(w.product.id)).toEqual({ avg: 2, count: 1 });
  });

  it('hidden reviews leave lists and totals, and come back when restored', async () => {
    const w = await world();
    const created = await post(w, { rating: 5 });
    const id = created.body.data.id;
    await request(app).post(`/api/admin/reviews/${id}/hide`).set(w.admin.auth).expect(200);
    expect(await productStats(w.product.id)).toEqual({ avg: null, count: 0 });
    expect((await request(app).get(`/api/reviews/products/${w.product.id}`)).body.data).toHaveLength(0);
    await request(app).post(`/api/admin/reviews/${id}/restore`).set(w.admin.auth).expect(200);
    expect(await productStats(w.product.id)).toEqual({ avg: 5, count: 1 });
    expect((await request(app).get(`/api/reviews/products/${w.product.id}`)).body.data).toHaveLength(1);
  });

  it('product API exposes the average and count', async () => {
    const w = await world();
    await post(w, { rating: 4 });
    const res = await request(app).get(`/api/products/${w.product.id}`);
    expect(res.body.data.ratingAverage).toBe(4);
    expect(res.body.data.reviewCount).toBe(1);
  });
});

describe('edit window and ownership', () => {
  it('allows changes inside 30 days and refuses after', async () => {
    const w = await world();
    const id = (await post(w)).body.data.id;
    await prisma.review.update({ where: { id }, data: { createdAt: new Date(Date.now() - 29 * DAY) } });
    await request(app).patch(`/api/reviews/${id}`).set(w.customer.auth).send({ comment: 'ok' }).expect(200);
    await prisma.review.update({ where: { id }, data: { createdAt: new Date(Date.now() - 31 * DAY) } });
    await request(app).patch(`/api/reviews/${id}`).set(w.customer.auth).send({ comment: 'late' }).expect(400);
    await request(app).delete(`/api/reviews/${id}`).set(w.customer.auth).expect(400);
  });

  it("a user cannot edit, delete or hide another user's review", async () => {
    const w = await world();
    const id = (await post(w, { rating: 5 })).body.data.id;
    expect((await request(app).patch(`/api/reviews/${id}`).set(w.other.auth).send({ rating: 1 })).status).toBe(404);
    expect((await request(app).delete(`/api/reviews/${id}`).set(w.other.auth)).status).toBe(404);
    expect((await request(app).post(`/api/admin/reviews/${id}/hide`).set(w.other.auth)).status).toBe(403);
    expect(await productStats(w.product.id)).toEqual({ avg: 5, count: 1 });
  });
});

describe('reports', () => {
  it('one report per user, none on your own review, and admin sees the reported list', async () => {
    const w = await world();
    const id = (await post(w)).body.data.id;
    expect((await request(app).post(`/api/reviews/${id}/report`).set(w.customer.auth).send({})).status).toBe(400);
    expect((await request(app).post(`/api/reviews/${id}/report`).set(w.other.auth).send({ reason: 'spam' })).status).toBe(201);
    expect((await request(app).post(`/api/reviews/${id}/report`).set(w.other.auth).send({})).status).toBe(409);
    expect(await prisma.reviewReport.count()).toBe(1);

    const reported = await request(app).get('/api/admin/reviews?filter=reported').set(w.admin.auth);
    expect(reported.body.data.items).toHaveLength(1);
    expect(reported.body.data.items[0].reportCount).toBe(1);
    expect((await request(app).get('/api/admin/reviews?filter=all').set(w.customer.auth)).status).toBe(403);

    const hit = await request(app).get('/api/admin/reviews?filter=all&search=' + encodeURIComponent(w.product.name.slice(0, 4))).set(w.admin.auth);
    expect(hit.status).toBe(200);
    expect(hit.body.data.items).toHaveLength(1);
    const miss = await request(app).get('/api/admin/reviews?filter=all&search=zzz-no-such-review').set(w.admin.auth);
    expect(miss.body.data.items).toHaveLength(0);
    expect(miss.body.data.total).toBe(0);
  });
});
