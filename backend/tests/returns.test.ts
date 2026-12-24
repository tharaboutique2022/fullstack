import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const rz = vi.hoisted(() => ({ refund: vi.fn(), refunds: [] as Record<string, unknown>[], payments: [] as Record<string, unknown>[] }));
vi.mock('razorpay', () => ({
  default: class {
    payments = {
      refund: (...a: unknown[]) => rz.refund(...a),
      capture: vi.fn(),
      fetch: vi.fn(),
      all: async () => ({ items: rz.payments }),
    };
    refunds = { all: async () => ({ items: rz.refunds }) };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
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
import { refundPayment } from '../src/modules/payments/razorpay.service';
import { processRazorpayWebhook } from '../src/modules/payments/webhook.service';
import { priceReturnLines } from '../src/modules/returns/returns.amounts';
import { findPaymentMismatches } from '../src/services/reconciliation.service';
import { createPaidOrder, createProduct, createUser, resetDb } from './helpers/db';

const DAY = 24 * 3600_000;
let n = 0;

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  rz.refund.mockReset();
  rz.refunds = [];
  rz.payments = [];
  rz.refund.mockImplementation(async () => ({ id: `rfnd_${++n}` }));
});
afterAll(() => prisma.$disconnect());

/** Delivered order: item A 2 x 500, item B 1 x 300; subtotal 1300, coupon 130, fees 51 -> total 1221. */
async function deliveredOrder(over: { deliveredAgoDays?: number; discount?: number } = {}) {
  const customer = await createUser();
  const admin = await createUser('admin');
  const a = await createProduct(500);
  const b = await createProduct(300);
  const discount = over.discount ?? 130;
  const order = await createPaidOrder(customer.user.id, {
    status: 'delivered',
    deliveredAt: new Date(Date.now() - (over.deliveredAgoDays ?? 1) * DAY),
    discountAmount: discount,
    totalAmount: 1300 - discount + 51,
    paymentRef: `pay_${++n}`,
  });
  const itemA = await prisma.orderItem.create({ data: { orderId: order.id, productId: a.id, quantity: 2, priceAtOrder: 500, productName: 'A' } });
  const itemB = await prisma.orderItem.create({ data: { orderId: order.id, productId: b.id, quantity: 1, priceAtOrder: 300, productName: 'B' } });
  return { customer, admin, order, a, b, itemA, itemB };
}

const asCustomer = (w: { customer: { auth: Record<string, string> } }) => w.customer.auth;
const asAdmin = (w: { admin: { auth: Record<string, string> } }) => w.admin.auth;

async function requestReturn(w: Awaited<ReturnType<typeof deliveredOrder>>, items: { orderItemId: string; quantity: number }[], reasonType = 'customer_remorse') {
  return request(app).post('/api/returns').set(asCustomer(w)).send({ orderId: w.order.id, items, reasonType, reason: 'Does not fit me' });
}
async function adminStep(w: Awaited<ReturnType<typeof deliveredOrder>>, id: string, step: string, body: object = {}) {
  return request(app).post(`/api/admin/returns/${id}/${step}`).set(asAdmin(w)).send(body);
}
async function toReceived(w: Awaited<ReturnType<typeof deliveredOrder>>, id: string, restock = false) {
  expect((await adminStep(w, id, 'approve')).status).toBe(200);
  expect((await adminStep(w, id, 'receive', { restock })).status).toBe(200);
}

describe('return amounts', () => {
  it('splits the coupon in proportion and the pieces add up to what was paid', () => {
    const lines = [
      { orderItemId: 'a', price: 500, ordered: 2, alreadyReturned: 0, alreadyAmount: 0, requested: 1 },
      { orderItemId: 'b', price: 300, ordered: 1, alreadyReturned: 0, alreadyAmount: 0, requested: 0 },
    ];
    const first = priceReturnLines(lines, 130);
    expect(first.get('a')).toBe(450); // 500 less 10% share of the coupon
    const second = priceReturnLines(
      [
        { ...lines[0], alreadyReturned: 1, alreadyAmount: 450, requested: 1 },
        { ...lines[1], requested: 1 },
      ],
      130
    );
    expect((first.get('a') ?? 0) + (second.get('a') ?? 0) + (second.get('b') ?? 0)).toBe(1170);
  });

  it('absorbs rounding so a full return equals subtotal minus discount', () => {
    const lines = [1, 2, 3].map((i) => ({ orderItemId: `i${i}`, price: 33.33, ordered: 1, alreadyReturned: 0, alreadyAmount: 0, requested: 1 }));
    const total = [...priceReturnLines(lines, 10).values()].reduce((s, v) => s + Math.round(v * 100), 0);
    expect(total).toBe(Math.round((33.33 * 3 - 10) * 100));
  });
});

describe('requesting a return', () => {
  it('works inside 7 days and is refused after', async () => {
    const ok = await deliveredOrder({ deliveredAgoDays: 6 });
    expect((await requestReturn(ok, [{ orderItemId: ok.itemA.id, quantity: 1 }])).status).toBe(201);
    const late = await deliveredOrder({ deliveredAgoDays: 8 });
    const res = await requestReturn(late, [{ orderItemId: late.itemA.id, quantity: 1 }]);
    expect(res.status).toBe(400);
    const eligibility = await request(app).get(`/api/returns/eligibility/${late.order.id}`).set(asCustomer(late));
    expect(eligibility.body.data.canRequest).toBe(false);
  });

  it('only delivered orders, and only the owner', async () => {
    const w = await deliveredOrder();
    await prisma.order.update({ where: { id: w.order.id }, data: { status: 'shipped', deliveredAt: null } });
    expect((await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).status).toBe(400);
    const other = await createUser();
    const res = await request(app).get(`/api/returns/eligibility/${w.order.id}`).set(other.auth);
    expect(res.status).toBe(404);
    await prisma.order.update({ where: { id: w.order.id }, data: { status: 'delivered', deliveredAt: new Date() } });
    const created = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }]))
      .body.data.id as string;
    expect((await request(app).get(`/api/returns/${created}`).set(other.auth)).status).toBe(404);
    expect((await request(app).get(`/api/returns/${created}`).set(asCustomer(w))).status).toBe(200);
    expect((await request(app).get('/api/returns').set(other.auth)).body.data).toEqual([]);
    expect((await request(app).get('/api/admin/returns').set(asCustomer(w))).status).toBe(403);

    const found = await request(app).get('/api/admin/returns?search=' + encodeURIComponent(w.order.orderNumber)).set(asAdmin(w));
    expect(found.body.data.items).toHaveLength(1);
    const none = await request(app).get('/api/admin/returns?search=NO-SUCH-ORDER').set(asAdmin(w));
    expect(none.body.data.items).toHaveLength(0);
    expect(none.body.data.pagination.total).toBe(0);
  });

  it('never more than ordered minus already requested; a rejected request frees the units', async () => {
    const w = await deliveredOrder();
    const first = await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 2 }]);
    expect(first.status).toBe(201);
    expect((await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).status).toBe(400);
    expect((await requestReturn(w, [{ orderItemId: w.itemB.id, quantity: 2 }])).status).toBe(400);
    expect((await adminStep(w, first.body.data.id, 'reject', { note: 'Used item' })).status).toBe(200);
    expect((await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 2 }])).status).toBe(201);
  });

  it('two simultaneous requests cannot both take the same units', async () => {
    const w = await deliveredOrder();
    const body = [{ orderItemId: w.itemB.id, quantity: 1 }];
    const results = await Promise.all([requestReturn(w, body), requestReturn(w, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
  });

  it('rejects photos the customer did not upload for a return', async () => {
    const w = await deliveredOrder();
    const res = await request(app)
      .post('/api/returns')
      .set(asCustomer(w))
      .send({ orderId: w.order.id, items: [{ orderItemId: w.itemA.id, quantity: 1 }], reasonType: 'defective', reason: 'Broken seal', photoUrls: ['https://example.com/x.jpg'] });
    expect(res.status).toBe(400);
  });
});

describe('admin flow and refund', () => {
  it('refunds one of two items with the coupon share, restocks only when chosen', async () => {
    const w = await deliveredOrder();
    const stockBefore = (await prisma.product.findUniqueOrThrow({ where: { id: w.b.id } })).stockQuantity;
    const created = await requestReturn(w, [{ orderItemId: w.itemB.id, quantity: 1 }]);
    const id = created.body.data.id as string;
    expect(created.body.data.itemsAmount).toBe('270.00'); // 300 less 10%

    await toReceived(w, id, false);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: w.b.id } })).stockQuantity).toBe(stockBefore);

    const refunded = await adminStep(w, id, 'refund');
    expect(refunded.status).toBe(200);
    expect(refunded.body.data.status).toBe('refunded');
    expect(rz.refund).toHaveBeenCalledWith(w.order.paymentRef, expect.objectContaining({ amount: 27000 }));

    const order = await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } });
    expect(Number(order.refundedTotal)).toBe(270);
    expect(order.paymentStatus).toBe('paid'); // partial: not "refunded"
    const rows = await prisma.refund.findMany({ where: { orderId: w.order.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].returnRequestId).toBe(id);
    expect(rows[0].status).toBe('issued');
    const events = await prisma.orderEvent.findMany({ where: { orderId: w.order.id, type: 'refunded' } });
    expect(events).toHaveLength(1);
  });

  it('puts stock back when restock is chosen, exactly once', async () => {
    const w = await deliveredOrder();
    const before = (await prisma.product.findUniqueOrThrow({ where: { id: w.a.id } })).stockQuantity;
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 2 }])).body.data.id as string;
    await toReceived(w, id, true);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: w.a.id } })).stockQuantity).toBe(before + 2);
    expect((await adminStep(w, id, 'receive', { restock: true })).status).toBe(400);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: w.a.id } })).stockQuantity).toBe(before + 2);
  });

  it('refund needs the goods received first', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    expect((await adminStep(w, id, 'refund')).status).toBe(400);
    expect(rz.refund).not.toHaveBeenCalled();
  });

  it('partial then full: paymentStatus becomes refunded only at the full amount; shipping for a defective item', async () => {
    const w = await deliveredOrder();
    const first = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 2 }])).body.data.id as string;
    await toReceived(w, first);
    await adminStep(w, first, 'refund');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } })).paymentStatus).toBe('paid');

    const second = (await requestReturn(w, [{ orderItemId: w.itemB.id, quantity: 1 }], 'defective')).body.data.id as string;
    await toReceived(w, second);
    const res = await adminStep(w, second, 'refund', { includeShipping: true });
    expect(res.body.data.status).toBe('refunded');
    expect(res.body.data.shippingRefund).toBe('51.00');

    const order = await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } });
    expect(Number(order.refundedTotal)).toBe(1221);
    expect(order.paymentStatus).toBe('refunded');
  });

  it('shipping is refused for a change-of-mind return', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await toReceived(w, id);
    expect((await adminStep(w, id, 'refund', { includeShipping: true })).status).toBe(400);
    expect(rz.refund).not.toHaveBeenCalled();
  });

  it('a refund above what was paid is rejected and changes nothing', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await expect(
      refundPayment({ id: w.order.id, kind: 'order', number: w.order.orderNumber, paymentRef: w.order.paymentRef, refundId: null }, 5000, { returnRequestId: id })
    ).rejects.toThrow();
    expect(rz.refund).not.toHaveBeenCalled();
    expect(Number((await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } })).refundedTotal)).toBe(0);
    expect(await prisma.refund.count()).toBe(0);
  });

  it('a double click refunds once', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await toReceived(w, id);
    const results = await Promise.all([adminStep(w, id, 'refund'), adminStep(w, id, 'refund')]);
    expect(rz.refund).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.status).sort()).toContain(200);
    expect(await prisma.refund.count({ where: { status: { not: 'failed' } } })).toBe(1);
    expect(Number((await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } })).refundedTotal)).toBe(450);
  });

  it('a failed refund releases the amount and can be retried', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await toReceived(w, id);
    rz.refund.mockRejectedValueOnce({ error: { description: 'Insufficient balance' } });

    const failed = await adminStep(w, id, 'refund');
    expect(failed.status).toBe(200);
    expect(failed.body.data.status).toBe('received');
    expect(failed.body.data.refundError).toBe('Insufficient balance');
    expect(Number((await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } })).refundedTotal)).toBe(0);

    const retried = await adminStep(w, id, 'refund');
    expect(retried.body.data.status).toBe('refunded');
    expect(retried.body.data.refundError).toBeNull();
    const rows = await prisma.refund.findMany({ where: { orderId: w.order.id }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.status)).toEqual(['failed', 'issued']);
    expect(Number((await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } })).refundedTotal)).toBe(450);
  });
});

describe('webhooks and reconciliation', () => {
  async function refundedReturn() {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await toReceived(w, id);
    await adminStep(w, id, 'refund');
    const row = await prisma.refund.findFirstOrThrow({ where: { orderId: w.order.id } });
    return { w, id, row };
  }
  const entity = (row: { id: string; razorpayRefundId: string | null }, paymentId: string, extra = {}) => ({
    id: row.razorpayRefundId!,
    payment_id: paymentId,
    amount: 45000,
    notes: { refundRowId: row.id },
    ...extra,
  });

  it('refund.processed marks the ledger row processed; replay is a no-op', async () => {
    const { w, row } = await refundedReturn();
    const evt = { event: 'refund.processed', payload: { refund: { entity: entity(row, w.order.paymentRef!) } } };
    await processRazorpayWebhook(evt);
    await processRazorpayWebhook(evt);
    expect((await prisma.refund.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('processed');
    expect(Number((await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } })).refundedTotal)).toBe(450);
    expect(await prisma.refund.count()).toBe(1);
  });

  it('refund.failed fails the row, gives the amount back and keeps the order paid', async () => {
    const { w, row } = await refundedReturn();
    await processRazorpayWebhook({
      event: 'refund.failed',
      payload: { refund: { entity: entity(row, w.order.paymentRef!, { error_description: 'Bank rejected' }) } },
    });
    expect((await prisma.refund.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('failed');
    const order = await prisma.order.findUniqueOrThrow({ where: { id: w.order.id } });
    expect(Number(order.refundedTotal)).toBe(0);
    expect(order.paymentStatus).toBe('paid');
    expect(order.refundError).toBe('Bank rejected');
  });

  it('reconciliation does not flag a valid partial refund', async () => {
    const { w, row } = await refundedReturn();
    rz.refunds = [{ id: row.razorpayRefundId, payment_id: w.order.paymentRef, amount: 45000, status: 'processed', created_at: Math.floor(Date.now() / 1000) - 7200 }];
    rz.payments = [
      { id: w.order.paymentRef, order_id: w.order.paymentTxnId, amount: 122100, currency: 'INR', status: 'captured', refund_status: 'partial', amount_refunded: 45000, created_at: Math.floor(Date.now() / 1000) - 7200 },
    ];
    const { candidates } = await findPaymentMismatches(new Date());
    expect(candidates.filter((c) => c.kind === 'refund_not_recorded' || c.kind === 'refund_unmatched')).toEqual([]);
  });
});

describe('review fixes', () => {
  it('a refund that fails after the return was refunded reopens the return for a retry', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await toReceived(w, id);
    await adminStep(w, id, 'refund');
    const row = await prisma.refund.findFirstOrThrow({ where: { orderId: w.order.id } });
    await processRazorpayWebhook({
      event: 'refund.failed',
      payload: { refund: { entity: { id: row.razorpayRefundId!, payment_id: w.order.paymentRef!, amount: 45000, notes: { refundRowId: row.id } } } },
    });
    expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id } })).status).toBe('received');
    const retried = await adminStep(w, id, 'refund');
    expect(retried.body.data.status).toBe('refunded');
  });

  it('a closed return cannot be refunded', async () => {
    const w = await deliveredOrder();
    const id = (await requestReturn(w, [{ orderItemId: w.itemA.id, quantity: 1 }])).body.data.id as string;
    await toReceived(w, id);
    expect((await adminStep(w, id, 'close', { note: 'Not as described' })).status).toBe(200);
    expect((await adminStep(w, id, 'refund')).status).toBe(400);
    expect(rz.refund).not.toHaveBeenCalled();
  });
});
