import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { countRecipients, createBroadcast, failInterruptedBroadcasts, runBroadcast } from '../src/modules/broadcasts/broadcast.service';
import { setPushClientForTests, type PushMessage } from '../src/services/push.service';
import { createBooking, createPaidOrder, createUser, resetDb } from './helpers/db';

const sent: PushMessage[] = [];

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  sent.length = 0;
  setPushClientForTests({
    send: async (messages) => {
      sent.push(...messages);
      return messages.map((_, i) => ({ status: 'ok' as const, ticketId: `t${sent.length}-${i}` }));
    },
    getReceipts: async () => ({}),
  });
});

async function customer(opts: { offers?: boolean; token?: string } = {}) {
  const c = await createUser();
  if (opts.offers !== undefined) await prisma.notificationPreference.create({ data: { userId: c.user.id, offers: opts.offers } });
  if (opts.token) await prisma.pushToken.create({ data: { userId: c.user.id, token: `ExponentPushToken[${opts.token}]`, platform: 'android' } });
  return c;
}

describe('broadcasts', () => {
  it('selects segments and only customers who allowed offers', async () => {
    const buyer = await customer({ offers: true });
    await createPaidOrder(buyer.user.id);
    const booker = await customer({ offers: true });
    await createBooking(booker.user.id);
    const fresh = await customer({ offers: true });
    const optedOut = await customer({ offers: false });
    await customer(); // no preference row: default is off
    await createPaidOrder(optedOut.user.id);

    expect(await countRecipients('all')).toBe(3);
    expect(await countRecipients('ordered_30d')).toBe(1);
    expect(await countRecipients('booked')).toBe(1);
    expect(await countRecipients('no_order')).toBe(2);
    expect(fresh.user.id).toBeTruthy();
  });

  it('sends in batches, writes in-app messages and records the counts', async () => {
    const a = await customer({ offers: true, token: 'aaa' });
    await customer({ offers: true, token: 'bbb' });
    await customer({ offers: false, token: 'ccc' });
    const owner = await createUser('owner');

    const res = await request(app)
      .post('/api/admin/broadcasts')
      .set(owner.auth)
      .send({ title: 'Sale', body: 'Flat 20% off', segment: 'all', alsoInApp: true });
    expect(res.status).toBe(202);
    // The route sends after answering; wait for that run to finish.
    await expect
      .poll(async () => (await prisma.broadcast.findUniqueOrThrow({ where: { id: res.body.data.id } })).status)
      .toBe('sent');

    const row = await prisma.broadcast.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row).toMatchObject({ status: 'sent', recipientCount: 2, deviceCount: 2, inAppCount: 2 });
    expect(new Set(sent.map((m) => m.to))).toEqual(new Set(['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']));
    expect(await prisma.notification.count({ where: { userId: a.user.id, title: 'Sale' } })).toBe(1);
  });

  it('sends once when two runs start at the same time', async () => {
    const a = await customer({ offers: true, token: 'aaa' });
    const owner = await createUser('owner');
    const { id } = await createBroadcast(owner.user.id, { title: 'Sale', body: 'b', segment: 'all', alsoInApp: true });

    await Promise.all([runBroadcast(id), runBroadcast(id)]);

    expect(await prisma.broadcast.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: 'sent', recipientCount: 1, processedCount: 1, deviceCount: 1, inAppCount: 1,
    });
    expect(sent.map((m) => m.to)).toEqual(['ExponentPushToken[aaa]']);
    expect(await prisma.notification.count({ where: { userId: a.user.id } })).toBe(1);
  });

  it('after a restart, marks a half-sent broadcast failed and does not send it again', async () => {
    await customer({ offers: true, token: 'aaa' });
    const owner = await createUser('owner');
    const { id } = await createBroadcast(owner.user.id, { title: 't', body: 'b', segment: 'all', alsoInApp: true });
    const hoursAgo = new Date(Date.now() - 2 * 60 * 60_000);
    await prisma.broadcast.update({ where: { id }, data: { createdAt: hoursAgo, startedAt: hoursAgo, processedCount: 500 } });

    await failInterruptedBroadcasts();
    await runBroadcast(id);

    expect(await prisma.broadcast.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'failed', processedCount: 500 });
    expect(sent).toEqual([]);
  });

  it('allows three broadcasts a day', async () => {
    const owner = await createUser('owner');
    const now = new Date('2026-03-10T06:00:00Z');
    for (let i = 0; i < 3; i += 1) await createBroadcast(owner.user.id, { title: 't', body: 'b', segment: 'all', alsoInApp: false }, now);
    await expect(createBroadcast(owner.user.id, { title: 't', body: 'b', segment: 'all', alsoInApp: false }, now)).rejects.toMatchObject({ statusCode: 429 });
    // The next India-time day is free again.
    await prisma.broadcast.updateMany({ data: { createdAt: new Date('2026-03-09T06:00:00Z') } });
    await expect(createBroadcast(owner.user.id, { title: 't', body: 'b', segment: 'all', alsoInApp: false }, now)).resolves.toBeTruthy();
  });

  it('test-send reaches only the admin and uses no daily slot', async () => {
    const owner = await createUser('owner');
    await prisma.pushToken.create({ data: { userId: owner.user.id, token: 'ExponentPushToken[own]', platform: 'ios' } });
    await customer({ offers: true, token: 'zzz' });
    const res = await request(app).post('/api/admin/broadcasts/test').set(owner.auth).send({ title: 'Hi', body: 'Test' });
    expect(res.status).toBe(200);
    expect(sent.map((m) => m.to)).toEqual(['ExponentPushToken[own]']);
    expect(await prisma.broadcast.count()).toBe(0);
  });

  it('is closed to staff', async () => {
    const staff = await createUser('staff');
    expect((await request(app).get('/api/admin/broadcasts').set(staff.auth)).status).toBe(403);
  });
});
