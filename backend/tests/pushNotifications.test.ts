import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { dispatchNotification } from '../src/services/notification.service';
import { preferenceKeyFor } from '../src/services/notificationPreferences';
import {
  PUSH_BATCH_SIZE,
  TICKET_MAX_AGE_MS,
  processPushReceipts,
  sendPushToUsers,
  setPushClientForTests,
  type PushClient,
  type PushMessage,
  type PushReceiptResult,
  type PushTicketResult,
} from '../src/services/push.service';
import { createPaidOrder, createUser, resetDb } from './helpers/db';

class FakePush implements PushClient {
  batches: PushMessage[][] = [];
  failSend = false;
  failReceipts = false;
  /** token -> ticket error (default: accepted) */
  ticketErrors = new Map<string, string>();
  receipts: Record<string, PushReceiptResult> = {};
  private n = 0;
  async send(messages: PushMessage[]): Promise<PushTicketResult[]> {
    if (this.failSend) throw new Error('expo down');
    this.batches.push(messages);
    return messages.map((m) => {
      const error = this.ticketErrors.get(m.to);
      return error ? { status: 'error' as const, error } : { status: 'ok' as const, ticketId: `ticket-${++this.n}` };
    });
  }
  async getReceipts(ids: string[]) {
    if (this.failReceipts) throw new Error('expo down');
    return Object.fromEntries(ids.filter((id) => this.receipts[id]).map((id) => [id, this.receipts[id]]));
  }
  get sent() {
    return this.batches.flat();
  }
}

let push: FakePush;
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  push = new FakePush();
  setPushClientForTests(push);
});
afterAll(async () => {
  setPushClientForTests(null);
  await prisma.$disconnect();
});

const tokenOf = (n: number | string) => `ExponentPushToken[device-${n}]`;
const register = (u: { auth: Record<string, string> }, token: string, platform = 'android') =>
  request(app).post('/api/notifications/devices').set(u.auth).send({ token, platform, deviceName: 'Test phone' });

describe('device tokens', () => {
  it('requires login', async () => {
    expect((await request(app).post('/api/notifications/devices').send({ token: tokenOf(1), platform: 'ios' })).status).toBe(401);
    expect((await request(app).post('/api/notifications/devices/unregister').send({ token: tokenOf(1) })).status).toBe(401);
    expect((await request(app).get('/api/notifications/preferences')).status).toBe(401);
  });

  it('registers a device and is idempotent for the same token', async () => {
    const u = await createUser();
    expect((await register(u, tokenOf(1))).status).toBe(200);
    expect((await register(u, tokenOf(1), 'ios')).status).toBe(200);
    const rows = await prisma.pushToken.findMany({ where: { userId: u.user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].platform).toBe('ios');
  });

  it('rejects tokens that are not Expo tokens and unknown platforms', async () => {
    const u = await createUser();
    expect((await register(u, 'fcm-raw-token-123')).status).toBe(400);
    expect((await register(u, tokenOf(1), 'windows')).status).toBe(400);
    expect(await prisma.pushToken.count()).toBe(0);
  });

  it('one user can have several devices', async () => {
    const u = await createUser();
    await register(u, tokenOf('a'));
    await register(u, tokenOf('b'), 'ios');
    expect(await prisma.pushToken.count({ where: { userId: u.user.id } })).toBe(2);
    await dispatchNotification({ userId: u.user.id, type: 'order', title: 'T', body: 'B', entityType: 'order', entityId: 'o1' });
    expect(push.sent.map((m) => m.to).sort()).toEqual([tokenOf('a'), tokenOf('b')]);
  });

  it('replaces the owner when the same device is used by another account', async () => {
    const first = await createUser();
    const second = await createUser();
    await register(first, tokenOf(1));
    await register(second, tokenOf(1));
    const rows = await prisma.pushToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(second.user.id);
    await dispatchNotification({ userId: first.user.id, type: 'order', title: 'T', body: 'B' });
    expect(push.sent).toHaveLength(0);
  });

  it('unregister removes only the caller\'s token', async () => {
    const owner = await createUser();
    const other = await createUser();
    await register(owner, tokenOf(1));
    const attack = await request(app).post('/api/notifications/devices/unregister').set(other.auth).send({ token: tokenOf(1) });
    expect(attack.status).toBe(200);
    expect(await prisma.pushToken.count()).toBe(1);
    await request(app).post('/api/notifications/devices/unregister').set(owner.auth).send({ token: tokenOf(1) });
    expect(await prisma.pushToken.count()).toBe(0);
  });
});

describe('preferences', () => {
  it('defaults: orders and bookings on, offers off', async () => {
    const u = await createUser();
    const res = await request(app).get('/api/notifications/preferences').set(u.auth);
    expect(res.body.data).toEqual({ orders: true, bookings: true, offers: false });
  });

  it('updates some fields and keeps the rest; rejects empty or unknown input', async () => {
    const u = await createUser();
    const put = (body: object) => request(app).put('/api/notifications/preferences').set(u.auth).send(body);
    expect((await put({ orders: false })).body.data).toEqual({ orders: false, bookings: true, offers: false });
    expect((await put({ offers: true })).body.data).toEqual({ orders: false, bookings: true, offers: true });
    expect((await put({})).status).toBe(400);
    expect((await put({ admin: true })).status).toBe(400);
    expect((await put({ orders: 'yes' })).status).toBe(400);
  });

  it('preferences are per user', async () => {
    const a = await createUser();
    const b = await createUser();
    await request(app).put('/api/notifications/preferences').set(a.auth).send({ orders: false });
    expect((await request(app).get('/api/notifications/preferences').set(b.auth)).body.data.orders).toBe(true);
  });

  it('maps notification types to the right preference', () => {
    expect(preferenceKeyFor('order')).toBe('orders');
    expect(preferenceKeyFor('return')).toBe('orders');
    expect(preferenceKeyFor('booking')).toBe('bookings');
    expect(preferenceKeyFor('reminder')).toBe('bookings');
    expect(preferenceKeyFor('payment', 'order')).toBe('orders');
    expect(preferenceKeyFor('payment', 'booking')).toBe('bookings');
    expect(preferenceKeyFor('general')).toBe('offers');
  });
});

describe('dispatchNotification', () => {
  it('saves the in-app notification, sends a push with entity data, then the email', async () => {
    const u = await createUser();
    await register(u, tokenOf(1));
    const email = vi.fn().mockResolvedValue(undefined);
    await dispatchNotification({ userId: u.user.id, type: 'order', title: 'Shipped', body: 'On its way', entityType: 'order', entityId: 'o-1', email });
    expect(await prisma.notification.count({ where: { userId: u.user.id, type: 'order' } })).toBe(1);
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]).toMatchObject({ to: tokenOf(1), title: 'Shipped', body: 'On its way', data: { entityType: 'order', entityId: 'o-1' } });
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('respects preferences: the in-app notification stays, the push does not', async () => {
    const u = await createUser();
    await register(u, tokenOf(1));
    await request(app).put('/api/notifications/preferences').set(u.auth).send({ orders: false });
    await dispatchNotification({ userId: u.user.id, type: 'order', title: 'T', body: 'B', entityType: 'order', entityId: 'o' });
    await dispatchNotification({ userId: u.user.id, type: 'payment', title: 'T', body: 'B', entityType: 'order', entityId: 'o' });
    expect(push.sent).toHaveLength(0);
    expect(await prisma.notification.count({ where: { userId: u.user.id } })).toBe(2);
    await dispatchNotification({ userId: u.user.id, type: 'booking', title: 'T', body: 'B', entityType: 'booking', entityId: 'b' });
    expect(push.sent).toHaveLength(1);
  });

  it('offers (general) need an opt-in', async () => {
    const u = await createUser();
    await register(u, tokenOf(1));
    await dispatchNotification({ userId: u.user.id, type: 'general', title: 'Sale', body: 'B' });
    expect(push.sent).toHaveLength(0);
    await request(app).put('/api/notifications/preferences').set(u.auth).send({ offers: true });
    await dispatchNotification({ userId: u.user.id, type: 'general', title: 'Sale', body: 'B' });
    expect(push.sent).toHaveLength(1);
  });

  it('never throws when push, email or the in-app save fails, and later steps still run', async () => {
    const u = await createUser();
    await register(u, tokenOf(1));
    push.failSend = true;
    const email = vi.fn().mockRejectedValue(new Error('smtp down'));
    await expect(
      dispatchNotification({ userId: u.user.id, type: 'order', title: 'T', body: 'B', email })
    ).resolves.toBeUndefined();
    expect(await prisma.notification.count({ where: { userId: u.user.id } })).toBe(1);
    expect(email).toHaveBeenCalledTimes(1);

    // Unknown user: the in-app insert fails (foreign key) but nothing is thrown.
    await expect(dispatchNotification({ userId: 'no-such-user', type: 'order', title: 'T', body: 'B' })).resolves.toBeUndefined();
  });

  it('a failing push service never breaks an admin order status change', async () => {
    push.failSend = true;
    const admin = await createUser('admin');
    const customer = await createUser();
    await register(customer, tokenOf(1));
    const order = await createPaidOrder(customer.user.id, { status: 'confirmed' });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/status`).set(admin.auth).send({ status: 'processing' });
    expect(res.status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('processing');
  });

  it('sends the push for a real order status change (end to end)', async () => {
    const admin = await createUser('admin');
    const customer = await createUser();
    await register(customer, tokenOf(1));
    const order = await createPaidOrder(customer.user.id, { status: 'confirmed' });
    await request(app).patch(`/api/admin/orders/${order.id}/status`).set(admin.auth).send({ status: 'processing' });
    // The route does not wait for the notification, so poll briefly.
    await vi.waitFor(() => expect(push.sent).toHaveLength(1));
    expect(push.sent[0].data).toMatchObject({ entityType: 'order', entityId: order.id });
  });
});

describe('sending in batches and cleaning dead tokens', () => {
  it('splits into batches of at most 100', async () => {
    const u = await createUser();
    await prisma.pushToken.createMany({
      data: Array.from({ length: 250 }, (_, i) => ({ userId: u.user.id, token: tokenOf(i), platform: 'android' as const })),
    });
    await sendPushToUsers([u.user.id], { title: 'T', body: 'B', data: {} });
    expect(push.batches.map((b) => b.length).sort((a, b) => b - a)).toEqual([100, 100, 50]);
    expect(Math.max(...push.batches.map((b) => b.length))).toBeLessThanOrEqual(PUSH_BATCH_SIZE);
    expect(await prisma.pushTicket.count()).toBe(250);
  });

  it('deletes a token Expo rejects as DeviceNotRegistered right away', async () => {
    const u = await createUser();
    await register(u, tokenOf('dead'));
    await register(u, tokenOf('live'));
    push.ticketErrors.set(tokenOf('dead'), 'DeviceNotRegistered');
    await sendPushToUsers([u.user.id], { title: 'T', body: 'B', data: {} });
    expect((await prisma.pushToken.findMany()).map((t) => t.token)).toEqual([tokenOf('live')]);
  });
});

describe('receipts job', () => {
  const seedTicket = (ticketId: string, token: string, createdAt = new Date()) =>
    prisma.pushTicket.create({ data: { ticketId, token, createdAt } });

  it('removes tokens reported as DeviceNotRegistered and settles tickets', async () => {
    const u = await createUser();
    await register(u, tokenOf('dead'));
    await register(u, tokenOf('fine'));
    await seedTicket('t-dead', tokenOf('dead'));
    await seedTicket('t-fine', tokenOf('fine'));
    push.receipts = { 't-dead': { status: 'error', error: 'DeviceNotRegistered' }, 't-fine': { status: 'ok' } };

    const result = await processPushReceipts();
    expect(result).toMatchObject({ checked: 2, removedTokens: 1 });
    expect((await prisma.pushToken.findMany()).map((t) => t.token)).toEqual([tokenOf('fine')]);
    expect(await prisma.pushTicket.count()).toBe(0);
  });

  it('keeps a token that was re-registered after the ticket was created', async () => {
    const u = await createUser();
    await seedTicket('t-old-ticket', tokenOf(1), new Date(Date.now() - 600_000));
    await register(u, tokenOf(1)); // lastSeenAt is now, newer than the ticket
    push.receipts = { 't-old-ticket': { status: 'error', error: 'DeviceNotRegistered' } };
    const result = await processPushReceipts();
    expect(result.removedTokens).toBe(0);
    expect(await prisma.pushToken.count()).toBe(1);
  });

  it('keeps tickets whose receipt is not ready, keeps tokens on other errors', async () => {
    const u = await createUser();
    await register(u, tokenOf(1));
    await seedTicket('t-wait', tokenOf(1));
    await seedTicket('t-err', tokenOf(1));
    push.receipts = { 't-err': { status: 'error', error: 'MessageRateExceeded' } };
    await processPushReceipts();
    expect((await prisma.pushTicket.findMany()).map((t) => t.ticketId)).toEqual(['t-wait']);
    expect(await prisma.pushToken.count()).toBe(1);
  });

  it('keeps everything when the receipts request fails, and drops tickets older than 24 hours', async () => {
    const u = await createUser();
    await register(u, tokenOf(1));
    await seedTicket('t-new', tokenOf(1));
    await seedTicket('t-old', tokenOf(1), new Date(Date.now() - TICKET_MAX_AGE_MS - 60_000));
    push.failReceipts = true;
    const result = await processPushReceipts();
    expect(result.expired).toBe(1);
    expect((await prisma.pushTicket.findMany()).map((t) => t.ticketId)).toEqual(['t-new']);
    expect(await prisma.pushToken.count()).toBe(1);
  });
});

describe('unread count and mark all read', () => {
  it('counts unread, then clears them', async () => {
    const u = await createUser();
    const other = await createUser();
    await dispatchNotification({ userId: u.user.id, type: 'order', title: '1', body: 'b' });
    await dispatchNotification({ userId: u.user.id, type: 'return', title: '2', body: 'b' });
    await dispatchNotification({ userId: other.user.id, type: 'review', title: '3', body: 'b' });
    const count = () => request(app).get('/api/notifications/unread-count').set(u.auth).then((r) => r.body.data.count);
    expect(await count()).toBe(2);
    expect((await request(app).post('/api/notifications/read-all').set(u.auth)).status).toBe(200);
    expect(await count()).toBe(0);
    expect(await prisma.notification.count({ where: { userId: other.user.id, readAt: null } })).toBe(1);
  });
});
