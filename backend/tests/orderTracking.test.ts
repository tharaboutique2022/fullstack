import fs from 'fs';
import path from 'path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const refundMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: refundMock, fetch: vi.fn(), capture: vi.fn() };
    orders = {
      create: vi.fn().mockImplementation(async (input: { amount: number }) => ({ id: 'order_rzp_new', amount: input.amount })),
      fetchPayments: vi.fn().mockResolvedValue({ items: [] }),
    };
  },
}));
const notifyOrderUpdate = vi.fn();
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: (...args: unknown[]) => notifyOrderUpdate(...args),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { expireUnpaidOrders } from '../src/services/orderExpiry.service';
import { addAddress, createPaidOrder, createProduct, createUser, fillCart, resetDb } from './helpers/db';
import { webhookSignature } from './helpers/razorpay';

beforeEach(async () => {
  await resetDb();
  refundMock.mockReset();
  notifyOrderUpdate.mockReset();
});
afterAll(() => prisma.$disconnect());

type Account = Awaited<ReturnType<typeof createUser>>;

const patch = (admin: Account, id: string, body: Record<string, unknown>) =>
  request(app).patch(`/api/admin/orders/${id}/status`).set(admin.auth).send(body);
const ship = (admin: Account, id: string, extra: Record<string, unknown> = {}) =>
  patch(admin, id, { status: 'shipped', courierName: 'Delhivery', trackingId: 'DL123456', ...extra });

const events = (orderId: string) =>
  prisma.orderEvent.findMany({ where: { orderId }, orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }] });

/** Places a real order through the API so the `created` event comes from the real code path. */
async function placeOrder() {
  const customer = await createUser();
  await addAddress(customer.user.id);
  const product = await createProduct(500, { stockQuantity: 5 });
  await fillCart(customer.user.id, product.id, 1);
  const res = await request(app)
    .post('/api/orders')
    .set(customer.auth)
    .send({ contactPhone: '9876543210', paymentMethod: 'online' });
  expect(res.status).toBe(201);
  return { customer, orderId: res.body.data.order.id as string };
}

function webhook(event: unknown) {
  const body = JSON.stringify(event);
  return request(app)
    .post('/api/payments/razorpay/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', webhookSignature(body))
    .send(body);
}

const captured = {
  event: 'payment.captured',
  payload: { payment: { entity: { id: 'pay_t1', order_id: 'order_rzp_1', amount: 118000, currency: 'INR', status: 'captured' } } },
};

describe('order events: creation, payment, cancel, expiry, refund', () => {
  it('writes a "created" event when the order is placed, and the customer sees it', async () => {
    const { customer, orderId } = await placeOrder();

    const rows = await events(orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'created', toStatus: 'pending', actor: 'customer', actorId: customer.user.id });

    const res = await request(app).get(`/api/orders/${orderId}`).set(customer.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.events.map((e: { type: string }) => e.type)).toEqual(['created']);
    expect(res.body.data.events[0]).not.toHaveProperty('actorId'); // customers never get actor ids
  });

  it('a payment writes "paid" then pending -> confirmed, once, even if the webhook is replayed', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null, paidAt: null });

    expect((await webhook(captured)).status).toBe(200);
    expect((await webhook(captured)).status).toBe(200);

    const rows = await events(order.id);
    expect(rows.map((e) => [e.type, e.fromStatus, e.toStatus, e.actor])).toEqual([
      ['paid', null, null, 'system'],
      ['status_changed', 'pending', 'confirmed', 'system'],
    ]);
  });

  it('a payment that lands on an already cancelled order is recorded but does not un-cancel it', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'cancelled', paymentStatus: 'pending', paymentRef: null, paidAt: null });
    refundMock.mockResolvedValue({ id: 'rfnd_late' });

    await webhook(captured);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe('cancelled');
    const types = (await events(order.id)).map((e) => e.type);
    expect(types).toContain('paid');
    expect(types).not.toContain('status_changed');
    expect(types).toContain('refunded');
  });

  it('customer cancel writes a "cancelled" event with the reason and the customer as actor', async () => {
    const { customer, orderId } = await placeOrder();

    const res = await request(app).post(`/api/orders/${orderId}/cancel`).set(customer.auth).send({ reason: 'Changed my mind' });
    expect(res.status).toBe(200);

    const cancelled = (await events(orderId)).filter((e) => e.type === 'cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ fromStatus: 'pending', toStatus: 'cancelled', actor: 'customer', actorId: customer.user.id, note: 'Changed my mind' });
  });

  it('admin cancel of a paid order writes "cancelled" (admin) and "refunded" (system)', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockResolvedValue({ id: 'rfnd_1' });

    const res = await patch(admin, order.id, { status: 'cancelled' });
    expect(res.status).toBe(200);

    const rows = await events(order.id);
    expect(rows.map((e) => [e.type, e.actor])).toEqual([
      ['cancelled', 'admin'],
      ['refunded', 'system'],
    ]);
    expect(rows[0]).toMatchObject({ fromStatus: 'confirmed', toStatus: 'cancelled', actorId: admin.user.id });
    expect(rows[1].note).toContain('1180.00');
  });

  it('a failed refund writes no "refunded" event', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    refundMock.mockRejectedValue(new Error('gateway down'));

    await patch(admin, order.id, { status: 'cancelled' });

    expect((await events(order.id)).map((e) => e.type)).toEqual(['cancelled']);
  });

  it('the expiry job writes an "expired" event (system)', async () => {
    const { orderId } = await placeOrder();
    await prisma.order.update({ where: { id: orderId }, data: { createdAt: new Date(Date.now() - 45 * 60_000), paymentTxnId: 'order_exp' } });

    expect((await expireUnpaidOrders()).cancelled).toBe(1);

    const expired = (await events(orderId)).filter((e) => e.type === 'expired');
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ fromStatus: 'pending', toStatus: 'cancelled', actor: 'system', note: 'Payment not completed' });
    expect((await events(orderId)).some((e) => e.type === 'cancelled')).toBe(false);
  });

  it('the refund.processed webhook records one "refunded" event even when replayed', async () => {
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'cancelled' });
    const refundEvent = {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_w', payment_id: 'pay_1', amount: 118000, status: 'processed' } } },
    };

    await webhook(refundEvent);
    await webhook(refundEvent);

    expect((await events(order.id)).filter((e) => e.type === 'refunded')).toHaveLength(1);
  });
});

describe('shipping needs a courier and a tracking number', () => {
  it.each([
    ['no courier', { status: 'shipped', trackingId: 'TRK1' }],
    ['no tracking number', { status: 'shipped', courierName: 'DTDC' }],
    ['blank courier', { status: 'shipped', courierName: '   ', trackingId: 'TRK1' }],
    ['nothing at all', { status: 'shipped' }],
  ])('rejects shipped with %s and changes nothing', async (_name, body) => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'processing' });

    const res = await patch(admin, order.id, body);

    expect(res.status).toBe(400);
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe('processing');
    expect(saved.shippedAt).toBeNull();
    expect(await events(order.id)).toHaveLength(0);
    expect(notifyOrderUpdate).not.toHaveBeenCalled();
  });

  it('rejects a tracking link that is not http(s)', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);

    for (const trackingUrl of ['javascript:alert(1)', 'file:///etc/passwd', 'not a url']) {
      expect((await ship(admin, order.id, { trackingUrl })).status).toBe(400);
    }
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('confirmed');
  });

  it('rejects courier or tracking details on any other status', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);

    const res = await patch(admin, order.id, { status: 'processing', courierName: 'DTDC', trackingId: 'X1' });
    expect(res.status).toBe(400);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('confirmed');
  });

  it('ships with the saved details, sets shippedAt, builds a link for a known courier and writes both events', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);

    const res = await ship(admin, order.id);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'shipped', courierName: 'Delhivery', trackingId: 'DL123456' });
    expect(res.body.data.trackingUrl).toContain('delhivery.com');
    expect(res.body.data.trackingUrl).toContain('DL123456');
    expect(res.body.data.shippedAt).toBeTruthy();
    expect(res.body.data.deliveredAt).toBeNull();
    expect((await events(order.id)).map((e) => e.type)).toEqual(['status_changed', 'tracking_added']);
  });

  it('keeps an admin-typed link, and leaves the link empty for an unknown courier', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const typed = await createPaidOrder(user.id);
    const unknown = await createPaidOrder(user.id);

    const a = await ship(admin, typed.id, { courierName: 'Local Express', trackingUrl: 'https://track.example.com/abc' });
    const b = await ship(admin, unknown.id, { courierName: 'Local Express' });

    expect(a.body.data.trackingUrl).toBe('https://track.example.com/abc');
    expect(b.body.data.trackingUrl).toBeNull();
  });

  it('delivered sets deliveredAt and writes the event; the whole walk is recorded in order', async () => {
    const admin = await createUser('admin');
    const { orderId } = await placeOrder();
    await prisma.order.update({ where: { id: orderId }, data: { paymentStatus: 'paid', paymentRef: 'pay_x', status: 'confirmed' } });

    expect((await patch(admin, orderId, { status: 'processing' })).status).toBe(200);
    expect((await ship(admin, orderId)).status).toBe(200);
    const delivered = await patch(admin, orderId, { status: 'delivered' });
    expect(delivered.status).toBe(200);
    expect(delivered.body.data.deliveredAt).toBeTruthy();

    const trail = delivered.body.data.events.map((e: { type: string; fromStatus: string | null; toStatus: string | null }) => [e.type, e.fromStatus, e.toStatus]);
    expect(trail).toEqual([
      ['created', null, 'pending'],
      ['status_changed', 'confirmed', 'processing'],
      ['status_changed', 'processing', 'shipped'],
      ['tracking_added', 'processing', 'shipped'],
      ['status_changed', 'shipped', 'delivered'],
    ]);
    const times = delivered.body.data.events.map((e: { createdAt: string }) => Date.parse(e.createdAt));
    expect([...times].sort((x, y) => x - y)).toEqual(times); // oldest first
  });

  it('changing the tracking of a shipped order records it, keeps shippedAt and tells the customer; repeating it is a no-op error', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);
    const first = await ship(admin, order.id);
    notifyOrderUpdate.mockClear();

    const res = await patch(admin, order.id, { status: 'shipped', trackingId: 'DL999', courierName: 'Delhivery' });

    expect(res.status).toBe(200);
    expect(res.body.data.trackingId).toBe('DL999');
    expect(res.body.data.trackingUrl).toContain('DL999'); // the old link was replaced, not kept
    expect(res.body.data.shippedAt).toBe(first.body.data.shippedAt);
    expect((await events(order.id)).map((e) => e.type)).toEqual(['status_changed', 'tracking_added', 'tracking_added']);
    expect(notifyOrderUpdate).toHaveBeenCalledTimes(1);

    const again = await patch(admin, order.id, { status: 'shipped', trackingId: 'DL999', courierName: 'Delhivery' });
    expect(again.status).toBe(400);
    expect(await events(order.id)).toHaveLength(3);
  });
});

describe('customer messages for shipped and delivered', () => {
  it('shipped: message carries courier, number and link; delivered: delivery message; one each', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);

    await ship(admin, order.id, { courierName: 'Local Express', trackingUrl: 'https://track.example.com/abc' });
    await patch(admin, order.id, { status: 'delivered' });

    expect(notifyOrderUpdate).toHaveBeenCalledTimes(2);
    const [, , , shippedTitle, shippedBody, shippedId] = notifyOrderUpdate.mock.calls[0];
    expect(shippedTitle).toMatch(/shipped/i);
    expect(shippedBody).toContain('Local Express');
    expect(shippedBody).toContain('DL123456');
    expect(shippedBody).toContain('https://track.example.com/abc');
    expect(shippedId).toBe(order.id);
    expect(notifyOrderUpdate.mock.calls[1][3]).toMatch(/delivered/i);
  });

  it('a note alone sends nothing to the customer', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);

    expect((await request(app).post(`/api/admin/orders/${order.id}/notes`).set(admin.auth).send({ note: 'Packed' })).status).toBe(201);
    expect(notifyOrderUpdate).not.toHaveBeenCalled();
  });
});

describe('admin notes', () => {
  it('an internal note is in the admin history but never in the customer response; a visible one is in both', async () => {
    const admin = await createUser('admin');
    const { orderId, customer } = await placeOrder();
    const notes = (body: Record<string, unknown>) => request(app).post(`/api/admin/orders/${orderId}/notes`).set(admin.auth).send(body);

    expect((await notes({ note: 'Customer called, wants a gift wrap' })).status).toBe(201);
    expect((await notes({ note: 'Left with the security guard', visibleToCustomer: true })).status).toBe(201);

    const adminView = await request(app).get(`/api/admin/orders/${orderId}`).set(admin.auth);
    const adminNotes = adminView.body.data.events.filter((e: { type: string }) => e.type === 'note');
    expect(adminNotes.map((e: { note: string; customerVisible: boolean }) => [e.note, e.customerVisible])).toEqual([
      ['Customer called, wants a gift wrap', false],
      ['Left with the security guard', true],
    ]);
    expect(adminNotes[0].actorId).toBe(admin.user.id);

    for (const url of [`/api/orders/${orderId}`, '/api/orders']) {
      const res = await request(app).get(url).set(customer.auth);
      const order = Array.isArray(res.body.data) ? res.body.data[0] : res.body.data;
      const visible = order.events.filter((e: { type: string }) => e.type === 'note').map((e: { note: string }) => e.note);
      expect(visible).toEqual(['Left with the security guard']);
    }
  });

  it('a note on a status change is part of that event', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id);

    await patch(admin, order.id, { status: 'processing', note: 'Being packed today' });

    const rows = await events(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'status_changed', note: 'Being packed today', customerVisible: true });
  });

  it('a note typed while cancelling is on the cancelled event and visible to the customer', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending', paymentRef: null });

    expect((await patch(admin, order.id, { status: 'cancelled', note: 'Out of stock, sorry' })).status).toBe(200);

    const rows = await events(order.id);
    expect(rows.map((e) => e.type)).toEqual(['cancelled']);
    expect(rows[0]).toMatchObject({ customerVisible: true, note: 'Cancelled by admin: Out of stock, sorry' });
  });

  it('rejects an empty or over-long note, an unknown order, and non-admins', async () => {
    const admin = await createUser('admin');
    const { user, auth } = await createUser();
    const order = await createPaidOrder(user.id);
    const post = (id: string, who: Record<string, string>, body: unknown) =>
      request(app).post(`/api/admin/orders/${id}/notes`).set(who).send(body as object);

    expect((await post(order.id, admin.auth, { note: '   ' })).status).toBe(400);
    expect((await post(order.id, admin.auth, { note: 'x'.repeat(501) })).status).toBe(400);
    expect((await post('00000000-0000-4000-8000-000000000000', admin.auth, { note: 'hi' })).status).toBe(404);
    expect((await post(order.id, auth, { note: 'hi' })).status).toBe(403);
    expect((await post(order.id, {}, { note: 'hi' })).status).toBe(401);
    expect(await events(order.id)).toHaveLength(0);
  });
});

describe('races', () => {
  it('two admins shipping the same order at once: one wins, one history row set', async () => {
    const admin = await createUser('admin');
    const { user } = await createUser();
    const order = await createPaidOrder(user.id, { status: 'processing' });

    const results = await Promise.all([ship(admin, order.id, { trackingId: 'A1' }), ship(admin, order.id, { trackingId: 'B2' })]);

    const codes = results.map((r) => r.status).sort();
    expect(codes[0]).toBe(200);
    // The loser either lost the status guard (409) or ran after the winner as a tracking update (200).
    expect([200, 409]).toContain(codes[1]);
    const rows = await events(order.id);
    expect(rows.filter((e) => e.type === 'status_changed')).toHaveLength(1);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('shipped');
  });

  it('customer and admin cancelling at once: exactly one cancelled event and one stock restore', async () => {
    const admin = await createUser('admin');
    const { customer, orderId } = await placeOrder();
    const stockAfterOrder = (await prisma.product.findFirstOrThrow()).stockQuantity;

    await Promise.all([
      request(app).post(`/api/orders/${orderId}/cancel`).set(customer.auth).send({ reason: 'Changed my mind' }),
      patch(admin, orderId, { status: 'cancelled' }),
    ]);

    expect((await events(orderId)).filter((e) => e.type === 'cancelled')).toHaveLength(1);
    expect((await prisma.product.findFirstOrThrow()).stockQuantity).toBe(stockAfterOrder + 1);
  });

  it('a payment and an expiry racing never leave a cancelled order without its history', async () => {
    const { orderId } = await placeOrder();
    await prisma.order.update({ where: { id: orderId }, data: { createdAt: new Date(Date.now() - 45 * 60_000), paymentTxnId: 'order_rzp_1' } });
    await prisma.order.update({ where: { id: orderId }, data: { totalAmount: 1180 } });

    await Promise.all([webhook(captured), expireUnpaidOrders()]);

    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const types = (await events(orderId)).map((e) => e.type);
    if (order.status === 'cancelled') {
      expect(types.some((t) => t === 'expired' || t === 'cancelled')).toBe(true);
    } else {
      expect(order.status).toBe('confirmed');
      expect(types).toEqual(expect.arrayContaining(['paid', 'status_changed']));
    }
    // Whatever won, every change in the row has a matching event (no status change without history).
    const statusEvents = (await events(orderId)).filter((e) => e.type === 'status_changed' || e.type === 'cancelled' || e.type === 'expired');
    expect(statusEvents.length).toBe(1);
  });
});

describe('migration backfill', () => {
  it('gives every existing order a "created" event and sets shipped/delivered times from the last update', async () => {
    const { user } = await createUser();
    const pending = await createPaidOrder(user.id, { status: 'pending', paymentStatus: 'pending' });
    const shipped = await createPaidOrder(user.id, { status: 'shipped' });
    const delivered = await createPaidOrder(user.id, { status: 'delivered' });
    expect(await prisma.orderEvent.count()).toBe(0);

    const sql = fs.readFileSync(
      path.resolve(__dirname, '../prisma/migrations/20261220090000_order_tracking_events/migration.sql'),
      'utf8'
    );
    const backfill = sql
      .slice(sql.indexOf('-- Backfill: existing orders'))
      .split(';')
      .map((statement) => statement.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    expect(backfill).toHaveLength(3);
    for (const statement of backfill) await prisma.$executeRawUnsafe(statement);

    for (const order of [pending, shipped, delivered]) {
      const rows = await events(order.id);
      expect(rows.map((e) => [e.type, e.toStatus, e.actor])).toEqual([['created', 'pending', 'customer']]);
      expect(rows[0].createdAt.getTime()).toBe(order.createdAt.getTime());
    }
    const [p, s, d] = await Promise.all([pending, shipped, delivered].map((o) => prisma.order.findUniqueOrThrow({ where: { id: o.id } })));
    expect([p.shippedAt, p.deliveredAt]).toEqual([null, null]);
    expect(s.shippedAt).not.toBeNull();
    expect(s.deliveredAt).toBeNull();
    expect(d.shippedAt).not.toBeNull();
    expect(d.deliveredAt).not.toBeNull();
  });
});
