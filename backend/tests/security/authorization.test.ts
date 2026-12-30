import { beforeEach, describe, expect, it, vi } from 'vitest';

// Every Razorpay call returns an empty, harmless result: these tests are about who may call what.
vi.mock('razorpay', () => {
  const stub = new Proxy({}, { get: () => async () => ({ items: [], id: 'stub', status: 'created' }) });
  return { default: class { payments = stub; orders = stub; refunds = stub; } };
});
vi.mock('../../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
}));
vi.mock('../../src/services/email.service', () => ({
  sendEmail: vi.fn(async () => ({ sent: false })),
  sendPasswordResetEmail: vi.fn(async () => ({ sent: false })),
  sendOrderUpdateEmail: vi.fn(),
  sendBookingUpdateEmail: vi.fn(),
}));

import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { resetRateLimits } from '../../src/middleware/rateLimit';
import { signToken } from '../../src/utils/jwt';
import { addAddress, createBooking, createPaidOrder, createProduct, createUser, fillCart, resetDb } from '../helpers/db';
import { listRoutes, unresolvedMounts, type RouteInfo } from './routeList';

const routes = listRoutes(app);
const key = (r: Pick<RouteInfo, 'method' | 'path'>) => `${r.method} ${r.path}`;
const UUID = '3f2b8a52-1c4e-4c6d-9a77-0b6f3e2a1d10';
const concrete = (path: string, value = UUID) => path.replace(/:[A-Za-z]+/g, value);

/**
 * Routes that may be called without a token. Adding a route that is not guarded and not listed here fails the suite:
 * either protect the route or add it here on purpose (with a reason).
 */
const PUBLIC_ROUTES: Record<string, string> = {
  'GET /health': 'liveness probe',
  'GET /ready': 'readiness probe',
  'GET /.well-known/apple-app-site-association': 'universal link association file (public by design)',
  'GET /.well-known/assetlinks.json': 'Android app link association file (public by design)',
  'GET /delete-account': 'public page explaining how to delete an account',
  'POST /delete-account': 'public request form for people who lost the app; only emails the owner, rate limited',
  'GET /api/app-config': 'minimum and latest app version and maintenance flag; the app reads it before sign-in',
  'GET /api/invoices/:id/download': 'invoice PDF; authorised by a signed 5 minute link made for the owner (tests/invoices.test.ts)',
  'GET /legal/:slug': 'public policy pages (store listings need a public URL)',
  'GET /api/banners': 'home screen banners, shown before sign-in',
  'GET /api/settings/public': 'support contact, fees and FAQ, shown to everyone',
  'GET /api/content/:slug': 'public policy text',
  'GET /p/:id': 'share landing page, no data read',
  'GET /s/:id': 'share landing page, no data read',
  'POST /api/payments/razorpay/webhook': 'Razorpay server call, authenticated by HMAC signature',
  'POST /api/payments/razorpay/callback': 'browser redirect from Razorpay checkout, verified by signature',
  'GET /api/payments/razorpay/callback': 'browser redirect from Razorpay checkout, verified by signature',
  'GET /api/payments/razorpay/complete': 'static result page',
  'POST /api/auth/register': 'sign up',
  'POST /api/auth/login': 'sign in',
  'POST /api/auth/refresh': 'authenticated by the refresh token itself',
  'POST /api/auth/logout': 'authenticated by the refresh token itself',
  'POST /api/auth/forgot-password': 'password reset, rate limited',
  'POST /api/auth/otp/request': 'phone login code, rate limited per IP and per number',
  'POST /api/auth/otp/verify': 'phone login with one-time code, rate limited and locked after 5 wrong tries',
  'POST /api/auth/otp/widget': 'phone login with an MSG91 widget token verified server-side, rate limited per IP',
  'POST /api/auth/reset-password': 'password reset with one-time code, rate limited',
  'GET /api/reviews/products/:productId': 'public reviews',
  'GET /api/reviews/providers/:providerId': 'public reviews',
  'GET /api/categories/products': 'public catalog',
  'GET /api/products': 'public catalog',
  'GET /api/products/:id': 'public catalog',
  'GET /api/categories/services': 'public catalog',
  'GET /api/service-providers': 'public catalog',
  'GET /api/service-providers/:id': 'public catalog',
  'GET /api/service-providers/:id/time-slots': 'public catalog',
  'GET /api/service-providers/:id/availability': 'public catalog',
  'GET /api/service-providers/:id/availability/month': 'public catalog',
  'GET /api/services': 'public catalog',
  'GET /api/services/:id': 'public catalog',
};

/** Every non-admin, authenticated route with a path parameter, and how its ownership is enforced. */
const OWNERSHIP: Record<string, 'idor-tested' | 'scoped-to-session'> = {
  'PATCH /api/cart/items/:id': 'idor-tested',
  'DELETE /api/cart/items/:id': 'idor-tested',
  'GET /api/bookings/:id': 'idor-tested',
  'POST /api/bookings/:id/reschedule': 'idor-tested',
  'POST /api/bookings/:id/cancel': 'idor-tested',
  'GET /api/orders/:id': 'idor-tested',
  'POST /api/orders/:id/cancel': 'idor-tested',
  'GET /api/returns/eligibility/:orderId': 'idor-tested', // tests/returns.test.ts
  'GET /api/returns/:id': 'idor-tested', // tests/returns.test.ts
  'GET /api/orders/:id/invoices': 'idor-tested', // tests/invoices.test.ts
  'POST /api/invoices/:id/link': 'idor-tested', // tests/invoices.test.ts
  'PATCH /api/reviews/:id': 'idor-tested', // tests/reviews.test.ts
  'DELETE /api/reviews/:id': 'idor-tested', // tests/reviews.test.ts
  'POST /api/reviews/:id/report': 'idor-tested', // tests/reviews.test.ts
  'POST /api/payments/bookings/:id/initiate': 'idor-tested',
  'POST /api/payments/bookings/:id/sync': 'idor-tested',
  'POST /api/payments/orders/:id/initiate': 'idor-tested',
  'POST /api/payments/orders/:id/sync': 'idor-tested',
  'GET /api/payments/orders/:id/status': 'idor-tested',
  'POST /api/notifications/:id/read': 'idor-tested',
  'PUT /api/addresses/:id': 'idor-tested',
  'DELETE /api/addresses/:id': 'idor-tested',
  'GET /api/wishlist/:productId/status': 'scoped-to-session', // keyed by (session user, catalog product)
  'DELETE /api/wishlist/:productId': 'scoped-to-session',
};

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

describe('route list', () => {
  it('is generated from the app and every mount path could be resolved', () => {
    expect(unresolvedMounts).toEqual([]);
    expect(routes.length).toBeGreaterThan(80);
    expect(routes.some((r) => r.path.startsWith('/api/admin/'))).toBe(true);
  });

  it('every route is either guarded by authenticate or deliberately public', () => {
    const unguarded = routes.filter((r) => !r.authenticated && !(key(r) in PUBLIC_ROUTES)).map(key);
    expect(unguarded, 'These routes have no auth guard and are not in PUBLIC_ROUTES').toEqual([]);
  });

  it('PUBLIC_ROUTES has no stale entries and none of them is secretly guarded', () => {
    const existing = new Map(routes.map((r) => [key(r), r]));
    for (const k of Object.keys(PUBLIC_ROUTES)) {
      expect(existing.has(k), `PUBLIC_ROUTES lists ${k}, which no longer exists`).toBe(true);
      expect(existing.get(k)!.authenticated, `${k} requires auth but is listed as public`).toBe(false);
    }
  });

  it('every /api/admin route has its own role rule, limited to staff roles', () => {
    const admin = routes.filter((r) => r.path.startsWith('/api/admin'));
    expect(admin.length).toBeGreaterThan(30);
    const weak = admin.filter((r) => !r.authenticated || !r.roles?.length || r.roles.some((role) => !['owner', 'manager', 'staff'].includes(role))).map(key);
    expect(weak).toEqual([]);
  });

  it('no non-admin route is restricted to admin by accident, and no admin-only route sits outside /api/admin', () => {
    const odd = routes.filter((r) => !r.path.startsWith('/api/admin') && r.roles?.length).map(key);
    expect(odd).toEqual([]);
  });

  it('every owned-resource route with a path parameter has an ownership rule', () => {
    const needing = routes
      .filter((r) => r.authenticated && !r.path.startsWith('/api/admin') && r.path.includes(':'))
      .map(key);
    const missing = needing.filter((k) => !(k in OWNERSHIP));
    expect(missing, 'Classify these in OWNERSHIP and add an IDOR test').toEqual([]);
    const stale = Object.keys(OWNERSHIP).filter((k) => !needing.includes(k));
    expect(stale).toEqual([]);
  });
});

describe('authentication on every protected route', () => {
  const protectedRoutes = routes.filter((r) => r.authenticated);

  it.each(protectedRoutes.map((r) => [key(r), r] as const))('%s: no token is 401', async (_name, route) => {
    const res = await request(app)[route.method.toLowerCase() as 'get'](concrete(route.path)).send({});
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it.each(protectedRoutes.map((r) => [key(r), r] as const))('%s: garbage, wrong-secret and expired tokens are 401', async (_name, route) => {
    const call = (token: string) =>
      request(app)[route.method.toLowerCase() as 'get'](concrete(route.path)).set('Authorization', `Bearer ${token}`).send({});
    expect((await call('not-a-jwt')).status).toBe(401);
    const forged = jwt.sign({ userId: UUID, role: 'owner', tv: 0 }, 'some-other-secret');
    expect((await call(forged)).status).toBe(401);
    const expired = jwt.sign({ userId: UUID, role: 'owner', tv: 0 }, process.env.JWT_SECRET!, { expiresIn: -10 });
    expect((await call(expired)).status).toBe(401);
    const noneAlg = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(`{"userId":"${UUID}","role":"owner"}`).toString('base64url')}.`;
    expect((await call(noneAlg)).status).toBe(401);
  });
});

describe('authorization on admin routes', () => {
  const adminRoutes = routes.filter((r) => r.path.startsWith('/api/admin'));

  it.each(adminRoutes.map((r) => [key(r), r] as const))('%s: a normal user gets 403', async (_name, route) => {
    const user = await createUser('user');
    const res = await request(app)[route.method.toLowerCase() as 'get'](concrete(route.path)).set(user.auth).send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('a token that CLAIMS admin but belongs to a customer is still a customer (role comes from the database)', async () => {
    const user = await createUser('user');
    const claimsAdmin = signToken({ userId: user.user.id, role: 'owner' });
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${claimsAdmin}`);
    expect(res.status).toBe(403);
  });

  it('a deleted user cannot use an old token', async () => {
    const user = await createUser('user');
    await prisma.user.delete({ where: { id: user.user.id } });
    expect((await request(app).get('/api/auth/me').set(user.auth)).status).toBe(401);
  });

  it('an admin is let through (the guard is not simply closing everything)', async () => {
    const admin = await createUser('admin');
    expect((await request(app).get('/api/admin/users').set(admin.auth)).status).toBe(200);
  });
});

describe('IDOR: one customer cannot touch another customer\'s data', () => {
  async function world() {
    const victim = await createUser('user');
    const attacker = await createUser('user');
    const product = await createProduct(500);
    const order = await createPaidOrder(victim.user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null, paidAt: null });
    const booking = await createBooking(victim.user.id);
    const address = await addAddress(victim.user.id);
    const cart = await fillCart(victim.user.id, product.id, 2);
    const cartItem = await prisma.cartItem.findFirstOrThrow({ where: { cartId: cart.id } });
    const notification = await prisma.notification.create({
      data: { userId: victim.user.id, type: 'order', title: 't', body: 'b' } as never,
    });
    return { victim, attacker, product, order, booking, address, cartItem, notification };
  }
  const blocked = (status: number) => [400, 403, 404].includes(status);

  it('orders: read, cancel, pay, sync and status of another customer\'s order are refused and change nothing', async () => {
    const w = await world();
    const a = w.attacker.auth;
    expect(blocked((await request(app).get(`/api/orders/${w.order.id}`).set(a)).status)).toBe(true);
    expect(blocked((await request(app).post(`/api/orders/${w.order.id}/cancel`).set(a).send({})).status)).toBe(true);
    expect(blocked((await request(app).post(`/api/payments/orders/${w.order.id}/initiate`).set(a)).status)).toBe(true);
    expect(blocked((await request(app).post(`/api/payments/orders/${w.order.id}/sync`).set(a)).status)).toBe(true);
    expect(blocked((await request(app).get(`/api/payments/orders/${w.order.id}/status`).set(a)).status)).toBe(true);
    const verify = await request(app)
      .post('/api/payments/razorpay/verify')
      .set(a)
      .send({ orderId: w.order.id, razorpayOrderId: 'order_x', razorpayPaymentId: 'pay_x', razorpaySignature: 'sig' });
    expect(blocked(verify.status)).toBe(true);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } });
    expect(after.status).toBe('pending');
    expect(after.paymentStatus).toBe('pending');
    // and the owner still can
    expect((await request(app).get(`/api/orders/${w.order.id}`).set(w.victim.auth)).status).toBe(200);
  });

  it('the order list only contains your own orders', async () => {
    const w = await world();
    const res = await request(app).get('/api/orders').set(w.attacker.auth);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(w.order.id);
  });

  it('bookings: read, reschedule, cancel and pay for another customer\'s booking are refused', async () => {
    const w = await world();
    const a = w.attacker.auth;
    expect(blocked((await request(app).get(`/api/bookings/${w.booking.id}`).set(a)).status)).toBe(true);
    expect(
      blocked((await request(app).post(`/api/bookings/${w.booking.id}/reschedule`).set(a).send({ bookingDate: '2030-01-10', bookingTime: '11:00 AM' })).status)
    ).toBe(true);
    expect(blocked((await request(app).post(`/api/bookings/${w.booking.id}/cancel`).set(a).send({})).status)).toBe(true);
    expect(blocked((await request(app).post(`/api/payments/bookings/${w.booking.id}/initiate`).set(a)).status)).toBe(true);
    expect(blocked((await request(app).post(`/api/payments/bookings/${w.booking.id}/sync`).set(a)).status)).toBe(true);
    expect(
      blocked((await request(app).post('/api/payments/razorpay/verify').set(a).send({ bookingId: w.booking.id, razorpayOrderId: 'o', razorpayPaymentId: 'p', razorpaySignature: 's' })).status)
    ).toBe(true);
    const after = await prisma.booking.findUniqueOrThrow({ where: { id: w.booking.id } });
    expect(after.status).toBe(w.booking.status);
    expect(after.bookingTime).toBe(w.booking.bookingTime);
    expect(JSON.stringify((await request(app).get('/api/bookings').set(a)).body)).not.toContain(w.booking.id);
  });

  it('addresses: update and delete of another customer\'s address are refused; it cannot be used for an order', async () => {
    const w = await world();
    const a = w.attacker.auth;
    const put = await request(app).put(`/api/addresses/${w.address.id}`).set(a).send({ line1: 'Hijacked' });
    expect(blocked(put.status)).toBe(true);
    expect(blocked((await request(app).delete(`/api/addresses/${w.address.id}`).set(a)).status)).toBe(true);
    const still = await prisma.address.findUniqueOrThrow({ where: { id: w.address.id } });
    expect(still.line1).toBe('1 Test Street');
    expect(JSON.stringify((await request(app).get('/api/addresses').set(a)).body)).not.toContain(w.address.id);

    await fillCart(w.attacker.user.id, w.product.id, 1);
    const order = await request(app)
      .post('/api/orders')
      .set(a)
      .send({ addressId: w.address.id, contactPhone: '9876543210', paymentMethod: 'online' });
    expect(blocked(order.status)).toBe(true);
  });

  it('cart: another customer\'s cart line cannot be changed or removed, and is not in your cart', async () => {
    const w = await world();
    const a = w.attacker.auth;
    expect(blocked((await request(app).patch(`/api/cart/items/${w.cartItem.id}`).set(a).send({ quantity: 9 })).status)).toBe(true);
    expect(blocked((await request(app).delete(`/api/cart/items/${w.cartItem.id}`).set(a)).status)).toBe(true);
    const still = await prisma.cartItem.findUniqueOrThrow({ where: { id: w.cartItem.id } });
    expect(still.quantity).toBe(2);
    expect(JSON.stringify((await request(app).get('/api/cart').set(a)).body)).not.toContain(w.cartItem.id);
  });

  it('notifications: another customer\'s notification cannot be marked read, nor listed', async () => {
    const w = await world();
    const a = w.attacker.auth;
    expect(blocked((await request(app).post(`/api/notifications/${w.notification.id}/read`).set(a)).status)).toBe(true);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: w.notification.id } })).readAt).toBeNull();
    expect(JSON.stringify((await request(app).get('/api/notifications').set(a)).body)).not.toContain(w.notification.id);
    await request(app).post('/api/notifications/read-all').set(a);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: w.notification.id } })).readAt).toBeNull();
  });

  it('wishlist: lists are per customer', async () => {
    const w = await world();
    await prisma.wishlistItem.create({ data: { userId: w.victim.user.id, productId: w.product.id } });
    expect(JSON.stringify((await request(app).get('/api/wishlist').set(w.attacker.auth)).body)).not.toContain(w.product.id);
    await request(app).delete(`/api/wishlist/${w.product.id}`).set(w.attacker.auth);
    expect(await prisma.wishlistItem.count({ where: { userId: w.victim.user.id } })).toBe(1);
  });

  it('reviews: you cannot review a product from, or a service of, someone else\'s order or booking', async () => {
    const w = await world();
    const a = w.attacker.auth;
    const product = await request(app).post('/api/reviews/products').set(a).send({ productId: w.product.id, orderId: w.order.id, rating: 5 });
    expect(blocked(product.status)).toBe(true);
    const service = await request(app).post('/api/reviews/services').set(a).send({ providerId: w.booking.providerId, bookingId: w.booking.id, rating: 5 });
    expect(blocked(service.status)).toBe(true);
    expect(await prisma.review.count()).toBe(0);
  });

  it('profile and password: only ever act on the signed-in user', async () => {
    const w = await world();
    const res = await request(app).patch('/api/auth/me').set(w.attacker.auth).send({ name: 'Mallory', id: w.victim.user.id, role: 'owner', email: 'x@y.co' });
    expect(res.status).toBeLessThan(500);
    const victim = await prisma.user.findUniqueOrThrow({ where: { id: w.victim.user.id } });
    expect(victim.name).not.toBe('Mallory');
    const attacker = await prisma.user.findUniqueOrThrow({ where: { id: w.attacker.user.id } });
    expect(attacker.role).toBe('user'); // mass assignment of "role" is ignored
    expect(attacker.email).not.toBe('x@y.co');
  });

  it('responses never contain password hashes, reset codes or token hashes', async () => {
    const w = await world();
    for (const path of ['/api/auth/me']) {
      const text = JSON.stringify((await request(app).get(path).set(w.victim.auth)).body);
      expect(text).not.toMatch(/passwordHash|resetOtp|tokenHash|tokenVersion/);
    }
    const admin = await createUser('admin');
    const customers = JSON.stringify((await request(app).get('/api/admin/users').set(admin.auth)).body);
    expect(customers).not.toMatch(/passwordHash|resetOtp|tokenHash/);
  });
});

describe('input validation', () => {
  const bodyRoutes = routes.filter((r) => ['POST', 'PUT', 'PATCH'].includes(r.method) && r.path !== '/api/payments/razorpay/webhook');

  async function tokenFor(route: RouteInfo) {
    if (!route.authenticated) return {} as Record<string, string>;
    return (await createUser(route.roles?.includes('admin') ? 'admin' : 'user')).auth;
  }

  it.each(bodyRoutes.map((r) => [key(r), r] as const))('%s: malformed JSON is 400, not 500', async (_name, route) => {
    const res = await request(app)
      [route.method.toLowerCase() as 'post'](concrete(route.path))
      .set(await tokenFor(route))
      .set('Content-Type', 'application/json')
      .send('{"broken": ');
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it.each(bodyRoutes.filter((r) => !r.path.startsWith('/api/admin')).map((r) => [key(r), r] as const))('%s: an oversized body is 413', async (_name, route) => {
    const res = await request(app)
      [route.method.toLowerCase() as 'post'](concrete(route.path))
      .set(await tokenFor(route))
      .send({ padding: 'x'.repeat(30_000) });
    expect(res.status).toBe(413);
  });

  const hostile: Array<[string, unknown]> = [
    ['empty object', {}],
    ['wrong types', { id: 12, name: ['a'], quantity: 'many', price: {}, email: 5, status: null }],
    ['NoSQL/SQL-looking strings', { id: { $gt: '' }, name: "'; DROP TABLE users;--", search: '%00', code: '${7*7}' }],
    ['prototype pollution', JSON.parse('{"__proto__": {"role": "admin"}, "constructor": {"prototype": {"isAdmin": true}}}')],
    ['huge numbers and negatives', { quantity: -1, amount: 1e308, page: -5, limit: 99999999 }],
    ['long strings', { name: 'a'.repeat(5000), comment: 'b'.repeat(5000), notes: 'c'.repeat(5000) }],
  ];

  it.each(bodyRoutes.map((r) => [key(r), r] as const))('%s: hostile bodies never cause a 5xx', async (_name, route) => {
    const auth = await tokenFor(route);
    for (const [label, body] of hostile) {
      const res = await request(app)
        [route.method.toLowerCase() as 'post'](concrete(route.path))
        .set(auth)
        .send(body as object);
      expect(res.status, `${label} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(500);
      expect(res.body?.success === undefined || typeof res.body.success === 'boolean').toBe(true);
    }
  });

  const getRoutes = routes.filter((r) => r.method === 'GET' && r.path !== '/api/payments/razorpay/complete');
  it.each(getRoutes.map((r) => [key(r), r] as const))('%s: hostile path and query values never cause a 5xx', async (_name, route) => {
    const auth = await tokenFor(route);
    for (const value of ["'", '%00', 'a'.repeat(2000), '../../etc/passwd', UUID]) {
      const res = await request(app)
        .get(concrete(route.path, encodeURIComponent(value)))
        .query({ page: '-1', limit: '99999', search: "' OR 1=1 --", sort: '__proto__', categoryId: value })
        .set(auth);
      expect(res.status, `${value.slice(0, 20)} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(500);
    }
  });

  it('webhook rejects unsigned and wrongly signed requests', async () => {
    const unsigned = await request(app).post('/api/payments/razorpay/webhook').set('Content-Type', 'application/json').send('{"event":"payment.captured"}');
    expect([400, 401]).toContain(unsigned.status);
    const wrong = await request(app)
      .post('/api/payments/razorpay/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', 'deadbeef')
      .send('{"event":"payment.captured"}');
    expect([400, 401]).toContain(wrong.status);
    expect(wrong.status).toBeLessThan(500);
  });
});
