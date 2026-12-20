import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: vi.fn(), capture: vi.fn() };
    orders = {
      create: vi.fn().mockImplementation(async (input: { amount: number }) => ({ id: 'order_rzp_new', amount: input.amount })),
      fetchPayments: vi.fn(),
    };
  },
}));
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { addAddress, createProduct, createUser, fillCart, resetDb } from './helpers/db';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

async function placeOrder(price: number, qty = 1) {
  const c = await createUser();
  await addAddress(c.user.id);
  const product = await createProduct(price);
  await fillCart(c.user.id, product.id, qty);
  const res = await request(app).post('/api/orders').set(c.auth).send({ contactPhone: '9876543210', paymentMethod: 'online' });
  expect(res.status).toBe(201);
  return res.body.data.order;
}

describe('fee settings change order totals', () => {
  it('uses the defaults (44 shipping, 7 platform) when nothing is saved', async () => {
    const order = await placeOrder(500);
    expect(order.shippingCharge).toBe('44.00');
    expect(order.platformFee).toBe('7.00');
    expect(Number(order.totalAmount)).toBe(551);
  });

  it('uses new fees after an admin changes them, and old orders keep what they were charged', async () => {
    const admin = await createUser('admin');
    const first = await placeOrder(500);
    const save = await request(app).put('/api/admin/settings').set(admin.auth).send({ flatShippingFee: 60, platformFee: 10 });
    expect(save.status).toBe(200);
    const second = await placeOrder(500);
    expect(second.shippingCharge).toBe('60.00');
    expect(second.platformFee).toBe('10.00');
    expect(Number(second.totalAmount)).toBe(570);
    const reread = await prisma.order.findUniqueOrThrow({ where: { id: first.id } });
    expect(Number(reread.shippingFee)).toBe(44);
  });

  it('free shipping applies at or above the threshold and the quote agrees with the order', async () => {
    const admin = await createUser('admin');
    await request(app).put('/api/admin/settings').set(admin.auth).send({ freeShippingAbove: 1000 });
    const below = await placeOrder(999);
    expect(below.shippingCharge).toBe('44.00');
    const at = await placeOrder(500, 2);
    expect(at.shippingCharge).toBe('0.00');
    expect(Number(at.totalAmount)).toBe(1007);

    const c = await createUser();
    const product = await createProduct(1200);
    await fillCart(c.user.id, product.id, 1);
    const quote = await request(app).get('/api/orders/checkout-quote').set(c.auth);
    expect(quote.body.data.shippingCharge).toBe('0.00');
    expect(quote.body.data.totalAmount).toBe('1207.00');
  });

  it('clearing the threshold turns free shipping off', async () => {
    const admin = await createUser('admin');
    await request(app).put('/api/admin/settings').set(admin.auth).send({ freeShippingAbove: 100 });
    await request(app).put('/api/admin/settings').set(admin.auth).send({ freeShippingAbove: '' });
    expect((await placeOrder(500)).shippingCharge).toBe('44.00');
  });

  it('rejects negative fees', async () => {
    const admin = await createUser('admin');
    const res = await request(app).put('/api/admin/settings').set(admin.auth).send({ platformFee: -5 });
    expect(res.status).toBe(400);
  });
});

describe('public pages and settings', () => {
  it('renders every default policy page as HTML marked as a draft', async () => {
    for (const slug of ['privacy', 'terms', 'refund', 'shipping', 'about']) {
      const res = await request(app).get(`/legal/${slug}`);
      expect(res.status).toBe(200);
      expect(res.type).toBe('text/html');
      expect(res.text).toContain('Draft, review before launch');
    }
  });

  it('shows edited text, escapes HTML and 404s unknown pages', async () => {
    const admin = await createUser('admin');
    const save = await request(app)
      .put('/api/admin/content/privacy')
      .set(admin.auth)
      .send({ title: 'Our Privacy', body: '## Heading\n\n<script>alert(1)</script> **bold** [site](https://example.com)' });
    expect(save.status).toBe(200);
    const page = await request(app).get('/legal/privacy');
    expect(page.text).toContain('<h3>Heading</h3>');
    expect(page.text).toContain('&lt;script&gt;');
    expect(page.text).not.toContain('<script>alert');
    expect(page.text).toContain('<strong>bold</strong>');
    expect((await request(app).get('/legal/nope')).status).toBe(404);
    const api = await request(app).get('/api/content/privacy');
    expect(api.body.data.title).toBe('Our Privacy');
    expect((await request(app).get('/api/content/nope')).status).toBe(404);
  });

  it('public settings expose support info, fees and FAQ but nothing private', async () => {
    const admin = await createUser('admin');
    await request(app).put('/api/admin/settings').set(admin.auth).send({ supportEmail: 'help@example.com', gstin: '29ABCDE1234F1Z5', legalName: 'Secret Ltd' });
    const res = await request(app).get('/api/settings/public');
    expect(res.status).toBe(200);
    expect(res.body.data.supportEmail).toBe('help@example.com');
    expect(res.body.data.faq.length).toBeGreaterThan(0);
    expect(res.body.data.pages).toHaveLength(5);
    expect(JSON.stringify(res.body)).not.toMatch(/gstin|legalName|Secret Ltd|29ABCDE/);
  });

  it('saves a custom FAQ', async () => {
    const admin = await createUser('admin');
    const res = await request(app).put('/api/admin/settings').set(admin.auth).send({ faq: [{ q: 'Q1?', a: 'A1' }] });
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/settings/public')).body.data.faq).toEqual([{ q: 'Q1?', a: 'A1' }]);
  });
});

describe('only an admin can edit', () => {
  it('customers and visitors cannot read or change settings or pages', async () => {
    const user = await createUser('user');
    for (const [method, path, body] of [
      ['get', '/api/admin/settings', undefined],
      ['put', '/api/admin/settings', { platformFee: 1 }],
      ['get', '/api/admin/content', undefined],
      ['put', '/api/admin/content/privacy', { title: 'x', body: 'y' }],
    ] as const) {
      expect((await request(app)[method](path).set(user.auth).send(body ?? {})).status).toBe(403);
      expect((await request(app)[method](path).send(body ?? {})).status).toBe(401);
    }
    expect(await prisma.appSetting.count()).toBe(0);
    expect(await prisma.contentPage.count()).toBe(0);
  });
});
