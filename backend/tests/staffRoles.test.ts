import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('razorpay', () => {
  const stub = new Proxy({}, { get: () => async () => ({ items: [], id: 'rfnd_1', status: 'processed' }) });
  return { default: class { payments = stub; orders = stub; refunds = stub; } };
});
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { pruneAuditLog } from '../src/modules/audit/audit.service';
import { createPaidOrder, createUser, resetDb } from './helpers/db';

const STRONG = 'Str0ng!Password';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

const get = (path: string, who: { auth: Record<string, string> }) => request(app).get(`/api/admin${path}`).set(who.auth);

describe('staff roles', () => {
  it('allows and denies sample routes per role', async () => {
    const [owner, manager, staff] = [await createUser('owner'), await createUser('manager'), await createUser('staff')];
    const table: Array<[string, number[]]> = [
      ['/orders', [200, 200, 200]],
      ['/bookings', [200, 200, 200]],
      ['/coupons', [200, 200, 403]],
      ['/users', [200, 200, 403]],
      ['/reconciliation/issues', [200, 200, 403]],
      ['/settings', [200, 403, 403]],
      ['/staff', [200, 403, 403]],
      ['/audit-log', [200, 403, 403]],
    ];
    for (const [path, expected] of table) {
      const got = [];
      for (const who of [owner, manager, staff]) got.push((await get(path, who)).status);
      expect([path, got]).toEqual([path, expected]);
    }
  });

  it('staff cannot refund, managers only up to Rs 5,000', async () => {
    const [owner, manager, staff] = [await createUser('owner'), await createUser('manager'), await createUser('staff')];
    const customer = await createUser();
    const big = await createPaidOrder(customer.user.id, { totalAmount: 9000 });
    const cancel = (who: typeof owner, id: string) =>
      request(app).patch(`/api/admin/orders/${id}/status`).set(who.auth).send({ status: 'cancelled' });

    expect((await cancel(staff, big.id)).status).toBe(403);
    expect((await cancel(manager, big.id)).status).toBe(403);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: big.id } })).status).toBe('confirmed');
    const small = await createPaidOrder(customer.user.id, { totalAmount: 900, paymentRef: 'pay_2', paymentTxnId: 'order_2' });
    expect((await cancel(manager, small.id)).status).toBe(200);
    expect((await cancel(owner, big.id)).status).toBe(200);

    const rows = await prisma.auditLog.findMany({ where: { entity: 'orders', moneyAction: true } });
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows[0].summary)).toContain('cancelled');
  });

  it('creates staff with strong passwords only, audits it without secrets, and blocks deactivated staff', async () => {
    const owner = await createUser('owner');
    const body = { name: 'Sam Staff', email: 'sam@test.local', password: 'weakpass', role: 'staff' };
    expect((await request(app).post('/api/admin/staff').set(owner.auth).send(body)).status).toBe(400);
    const created = await request(app).post('/api/admin/staff').set(owner.auth).send({ ...body, password: STRONG });
    expect(created.status).toBe(201);

    const login = await request(app).post('/api/auth/login').send({ email: body.email, password: STRONG });
    expect(login.status).toBe(200);
    const auth = { Authorization: `Bearer ${login.body.data.token}` };
    expect((await get('/orders', { auth })).status).toBe(200);

    const off = await request(app).patch(`/api/admin/staff/${created.body.data.id}`).set(owner.auth).send({ active: false });
    expect(off.status).toBe(200);
    expect((await get('/orders', { auth })).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken: login.body.data.refreshToken })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: body.email, password: STRONG })).status).toBe(401);

    const audit = await prisma.auditLog.findMany({ where: { entity: 'staff' }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['POST /staff', 'PATCH /staff/:id']);
    expect(audit[0]).toMatchObject({ actorId: owner.user.id, actorRole: 'owner' });
    const text = JSON.stringify(audit);
    expect(text).not.toContain(STRONG);
    expect(text).not.toContain('sam@test.local');
  });

  it('never removes the last owner', async () => {
    const owner = await createUser('owner');
    const patch = (body: object) => request(app).patch(`/api/admin/staff/${owner.user.id}`).set(owner.auth).send(body);
    expect((await patch({ role: 'manager' })).status).toBe(400);
    expect((await patch({ active: false })).status).toBe(400);
    await createUser('owner');
    expect((await patch({ role: 'manager' })).status).toBe(200);
  });

  it('prunes audit rows older than a year', async () => {
    const base = { actorName: 'a', actorRole: 'owner', action: 'x', entity: 'x', summary: {} };
    await prisma.auditLog.create({ data: { ...base, createdAt: new Date(Date.now() - 400 * 86_400_000) } });
    await prisma.auditLog.create({ data: base });
    expect(await pruneAuditLog()).toBe(1);
  });
});
