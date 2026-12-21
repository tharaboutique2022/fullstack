import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { createPaidOrder, createUser, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
});

const fetch = (auth: Record<string, string>, query: string) => request(app).get(`/api/admin/analytics?${query}`).set(auth);

describe('analytics', () => {
  it('nets off full and partial refunds, splits days at India midnight and compares periods', async () => {
    const owner = await createUser('owner');
    const { user } = await createUser();
    const order = (paidAt: string, extra: Record<string, unknown> = {}) =>
      createPaidOrder(user.id, { totalAmount: 1000, paidAt: new Date(paidAt), paymentTxnId: null, paymentRef: null, ...extra });
    await order('2026-03-09T18:29:00Z'); // 9 March 23:59 IST (previous period)
    await order('2026-03-09T18:30:00Z'); // 10 March 00:00 IST
    await order('2026-03-10T10:00:00Z', { refundedTotal: 250 }); // partial refund
    await order('2026-03-11T10:00:00Z', { paymentStatus: 'refunded', refundedTotal: 1000 });
    await order('2026-03-11T11:00:00Z', { paymentStatus: 'pending' }); // never paid

    const res = await fetch(owner.auth, 'from=2026-03-10&to=2026-03-11');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.summary).toMatchObject({ revenue: 1750, refunds: 1250, paidOrders: 3 });
    expect(d.previousRange).toEqual({ from: '2026-03-08', to: '2026-03-09' });
    expect(d.previousSummary).toMatchObject({ revenue: 1000, paidOrders: 1 });
    expect(d.series).toEqual([
      { period: '2026-03-10', revenue: 1750, orders: 2 },
      { period: '2026-03-11', revenue: 0, orders: 1 },
    ]);
    const month = await fetch(owner.auth, 'from=2026-03-01&to=2026-03-31&group=month');
    expect(month.body.data.series).toEqual([{ period: '2026-03-01', revenue: 2750, orders: 4 }]);
  });

  it('returns zeros for an empty range', async () => {
    const manager = await createUser('manager');
    const d = (await fetch(manager.auth, 'from=2020-01-01&to=2020-01-07&group=week')).body.data;
    expect(d.summary).toMatchObject({ revenue: 0, paidOrders: 0, averageOrderValue: 0 });
    expect(d.series.every((p: { revenue: number }) => p.revenue === 0)).toBe(true);
    expect(d.bookings).toMatchObject({ total: 0, noShowRate: 0 });
    expect(d.returns.rate).toBe(0);
  });

  it('is closed to staff and customers and rejects bad ranges', async () => {
    const [staff, customer, owner] = [await createUser('staff'), await createUser(), await createUser('owner')];
    expect((await fetch(staff.auth, '')).status).toBe(403);
    expect((await fetch(customer.auth, '')).status).toBe(403);
    expect((await fetch(owner.auth, 'from=2026-03-10&to=2026-03-01')).status).toBe(400);
    expect((await fetch(owner.auth, 'from=2026-02-31')).status).toBe(400);
    expect((await fetch(owner.auth, '')).status).toBe(200);
  });
});
