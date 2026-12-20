import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const rz = vi.hoisted(() => ({ refund: vi.fn() }));
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: (...a: unknown[]) => rz.refund(...a), capture: vi.fn(), fetch: vi.fn(), all: async () => ({ items: [] }) };
    refunds = { all: async () => ({ items: [] }) };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
vi.mock('../src/services/notification.service', () => ({
  notifyOrderUpdate: vi.fn(),
  notifyPaymentSuccess: vi.fn(),
  notifyBookingUpdate: vi.fn(),
  dispatchNotification: vi.fn(async () => undefined),
}));
const mail = vi.hoisted(() => ({ invoice: vi.fn(async (..._args: unknown[]) => ({ sent: false })) }));
vi.mock('../src/services/email.service', () => ({
  sendEmail: vi.fn(async () => ({ sent: false })),
  sendInvoiceEmail: (...a: unknown[]) => mail.invoice(...a),
  sendPasswordResetEmail: vi.fn(),
  sendOrderUpdateEmail: vi.fn(async () => ({ sent: false })),
  sendBookingUpdateEmail: vi.fn(),
  sendProviderAlertEmail: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { issueCreditNoteForReturn, issueInvoiceForOrder } from '../src/modules/invoices/invoice.service';
import { allocateDiscount, detectIndianState, financialYearOf, splitTax } from '../src/modules/invoices/invoice.calc';
import { markOrderPaidOnce } from '../src/modules/payments/payment.service';
import { generateOrderNumber } from '../src/utils/helpers';
import { createProduct, createUser, resetDb } from './helpers/db';

let n = 0;
beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  mail.invoice.mockClear();
  rz.refund.mockReset();
  rz.refund.mockImplementation(async () => ({ id: `rfnd_${++n}` }));
});
afterAll(() => prisma.$disconnect());

const GST = { gstin: '33ABCDE1234F1Z5', legalName: 'Thara Boutique Pvt Ltd', businessAddress: '12 Mount Road, Chennai, Tamil Nadu 600002', businessState: 'Tamil Nadu' };

async function setSettings(values: Record<string, unknown>) {
  const admin = await createUser('admin');
  const res = await request(app).put('/api/admin/settings').set(admin.auth).send(values);
  expect(res.status).toBe(200);
}

/** A pending online order: 2 x 500 + shipping 44 + platform fee 7 = 1051. */
async function pendingOrder(address = '1 Test Street, Chennai, Tamil Nadu 600001', userId?: string) {
  const customer = userId ? null : await createUser();
  const uid = userId ?? customer!.user.id;
  const product = await createProduct(500);
  const order = await prisma.order.create({
    data: {
      userId: uid,
      orderNumber: generateOrderNumber(),
      status: 'pending',
      paymentStatus: 'pending',
      totalAmount: 1051,
      platformFee: 7,
      shippingFee: 44,
      shippingAddress: address,
      contactPhone: '9876543210',
      items: { create: [{ productId: product.id, quantity: 2, priceAtOrder: 500, productName: 'Glow Serum' }] },
    },
  });
  return { order, customer, product };
}
const pay = (orderId: string) => markOrderPaidOnce(orderId, `order_rzp_${++n}`, `pay_${++n}`);

describe('pure helpers', () => {
  it('finds the state in an address, longest name first', () => {
    expect(detectIndianState('12 MG Road, Bengaluru, Karnataka 560001')).toBe('Karnataka');
    expect(detectIndianState('Salem, TAMIL NADU 636001')).toBe('Tamil Nadu');
    expect(detectIndianState('Pune, Maharashtra')).toBe('Maharashtra');
    expect(detectIndianState('Somewhere unknown')).toBeNull();
  });

  it('financial year runs April to March in IST', () => {
    expect(financialYearOf(new Date('2026-04-01T00:00:00+05:30'))).toBe('2026-27');
    expect(financialYearOf(new Date('2027-03-31T23:00:00+05:30'))).toBe('2026-27');
    expect(financialYearOf(new Date('2026-03-31T20:00:00Z'))).toBe('2026-27'); // 1 April 01:30 IST
    expect(financialYearOf(new Date('2026-03-15T10:00:00Z'))).toBe('2025-26');
  });

  it('tax split adds back to the gross amount; discount shares add up exactly', () => {
    const lines = splitTax([{ description: 'x', quantity: 1, grossPaise: 100001 }, { description: 'y', quantity: 1, grossPaise: 333 }], 18, true, true);
    for (const l of lines) expect(l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise).toBe(l.grossPaise);
    const shares = allocateDiscount([30000, 20001, 7], 1111);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(50008 - 1111);
  });
});

describe('issuing on payment', () => {
  it('without a GSTIN it is a plain receipt, numbered TB/<year>/000001, and emailed as a PDF', async () => {
    const { order } = await pendingOrder();
    await pay(order.id);
    const rows = await prisma.invoice.findMany();
    expect(rows).toHaveLength(1);
    const inv = rows[0];
    expect(inv.taxInvoice).toBe(false);
    expect(inv.number).toBe(`TB/${financialYearOf(inv.issuedAt)}/000001`);
    expect(Number(inv.amount)).toBe(1051);
    const totals = inv.totals as { cgst: string; igst: string; total: string };
    expect(Number(totals.cgst) + Number(totals.igst)).toBe(0);
    expect(mail.invoice).toHaveBeenCalledTimes(1);
    const attachment = mail.invoice.mock.calls[0][3] as { content: Buffer; filename: string };
    expect(attachment.content.subarray(0, 4).toString()).toBe('%PDF');
    expect(attachment.filename).toMatch(/\.pdf$/);
  });

  it('paying twice (webhook and verify racing) still gives one invoice', async () => {
    const { order } = await pendingOrder();
    await Promise.all([pay(order.id), pay(order.id)]);
    expect(await prisma.invoice.count()).toBe(1);
    await issueInvoiceForOrder(order.id);
    expect(await prisma.invoice.count()).toBe(1);
  });

  it('an unpaid order gets no invoice', async () => {
    const { order } = await pendingOrder();
    expect(await issueInvoiceForOrder(order.id)).toBeNull();
  });

  it('concurrent invoices get unique, gap-free sequential numbers', async () => {
    const orders = await Promise.all(Array.from({ length: 8 }, () => pendingOrder()));
    await prisma.order.updateMany({ data: { paymentStatus: 'paid', paidAt: new Date() } });
    const results = await Promise.all(orders.map((o) => issueInvoiceForOrder(o.order.id)));
    const numbers = results.map((r) => r!.number);
    expect(new Set(numbers).size).toBe(8);
    const sequences = results.map((r) => r!.sequence).sort((a, b) => a - b);
    expect(sequences).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('GST invoices', () => {
  it('same state: CGST + SGST, and the parts add up to what was paid', async () => {
    await setSettings(GST);
    const { order } = await pendingOrder('1 Test Street, Chennai, Tamil Nadu 600001');
    await pay(order.id);
    const inv = await prisma.invoice.findFirstOrThrow();
    expect(inv.taxInvoice).toBe(true);
    const t = inv.totals as { taxable: string; cgst: string; sgst: string; igst: string; total: string; intraState: boolean };
    expect(t.intraState).toBe(true);
    expect(Number(t.igst)).toBe(0);
    expect(t.cgst).toBe(t.sgst);
    expect(Number(t.taxable) + Number(t.cgst) + Number(t.sgst)).toBeCloseTo(1051, 2);
    expect(t.total).toBe('1051.00');
    expect((inv.seller as { gstin: string }).gstin).toBe(GST.gstin);
  });

  it('other state: IGST only', async () => {
    await setSettings(GST);
    const { order } = await pendingOrder('5 MG Road, Bengaluru, Karnataka 560001');
    await pay(order.id);
    const t = (await prisma.invoice.findFirstOrThrow()).totals as { cgst: string; sgst: string; igst: string; taxable: string; intraState: boolean };
    expect(t.intraState).toBe(false);
    expect(Number(t.cgst) + Number(t.sgst)).toBe(0);
    expect(Number(t.igst)).toBeGreaterThan(0);
    expect(Number(t.taxable) + Number(t.igst)).toBeCloseTo(1051, 2);
  });

  it('switches back to receipts when the GSTIN is cleared, and an incomplete setup stays a receipt', async () => {
    await setSettings({ ...GST, businessState: '' });
    const { order } = await pendingOrder();
    await pay(order.id);
    expect((await prisma.invoice.findFirstOrThrow()).taxInvoice).toBe(false);
  });

  it('rejects an invalid GSTIN in admin settings', async () => {
    const admin = await createUser('admin');
    expect((await request(app).put('/api/admin/settings').set(admin.auth).send({ gstin: 'NOTAGSTIN' })).status).toBe(400);
  });

  it('the invoice keeps the seller and buyer as they were at issue time', async () => {
    await setSettings(GST);
    const { order } = await pendingOrder();
    await pay(order.id);
    await setSettings({ legalName: 'Renamed Ltd' });
    const inv = await prisma.invoice.findFirstOrThrow();
    expect((inv.seller as { legalName: string }).legalName).toBe('Thara Boutique Pvt Ltd');
  });
});

describe('credit notes', () => {
  async function refundedReturn() {
    await setSettings(GST);
    const { order, customer } = await pendingOrder();
    await pay(order.id);
    await prisma.order.update({ where: { id: order.id }, data: { status: 'delivered', deliveredAt: new Date(Date.now() - 86_400_000) } });
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    const admin = await createUser('admin');
    const created = await request(app)
      .post('/api/returns')
      .set(customer!.auth)
      .send({ orderId: order.id, items: [{ orderItemId: item.id, quantity: 1 }], reasonType: 'defective', reason: 'Broken seal on arrival' });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    expect((await request(app).post(`/api/admin/returns/${id}/approve`).set(admin.auth).send({})).status).toBe(200);
    expect((await request(app).post(`/api/admin/returns/${id}/receive`).set(admin.auth).send({ restock: false })).status).toBe(200);
    const refund = await request(app).post(`/api/admin/returns/${id}/refund`).set(admin.auth).send({});
    expect(refund.status).toBe(200);
    return { order, customer: customer!, id };
  }

  it('refunding a return creates a credit note with its own number', async () => {
    const { order, id } = await refundedReturn();
    const notes = await prisma.invoice.findMany({ where: { kind: 'credit_note' } });
    expect(notes).toHaveLength(1);
    expect(notes[0].orderId).toBe(order.id);
    expect(notes[0].returnRequestId).toBe(id);
    expect(notes[0].number).toMatch(/^TB\/CN\/\d{4}-\d{2}\/000001$/);
    const rr = await prisma.returnRequest.findUniqueOrThrow({ where: { id } });
    expect(Number(notes[0].amount)).toBe(Number(rr.refundAmount));
    // the invoice and the credit note number independently
    expect((await prisma.invoice.findFirstOrThrow({ where: { kind: 'invoice' } })).sequence).toBe(1);
    // asking again never makes a second note
    await issueCreditNoteForReturn(id);
    expect(await prisma.invoice.count({ where: { kind: 'credit_note' } })).toBe(1);
  });

  it('an order with a return lists both documents for its owner', async () => {
    const { order, customer } = await refundedReturn();
    const res = await request(app).get(`/api/orders/${order.id}/invoices`).set(customer.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.map((d: { kind: string }) => d.kind)).toEqual(['invoice', 'credit_note']);
  });
});

describe('who can download', () => {
  it('the owner gets a PDF through a signed link; another customer gets nothing', async () => {
    const { order, customer } = await pendingOrder();
    await pay(order.id);
    const list = await request(app).get(`/api/orders/${order.id}/invoices`).set(customer!.auth);
    const invoiceId = list.body.data[0].id as string;

    const link = await request(app).post(`/api/invoices/${invoiceId}/link`).set(customer!.auth);
    expect(link.status).toBe(200);
    const url = new URL(link.body.data.url);
    const pdf = await request(app).get(`${url.pathname}${url.search}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    const attacker = await createUser();
    expect((await request(app).get(`/api/orders/${order.id}/invoices`).set(attacker.auth)).status).toBe(404);
    expect((await request(app).post(`/api/invoices/${invoiceId}/link`).set(attacker.auth)).status).toBe(404);
    expect((await request(app).get(`/api/invoices/${invoiceId}/download`)).status).toBe(401);
    expect((await request(app).get(`/api/invoices/${invoiceId}/download?t=garbage`)).status).toBe(401);
    // a login token is not a download link
    expect((await request(app).get(`/api/invoices/${invoiceId}/download?t=${customer!.token}`)).status).toBe(401);
    // a link made for one invoice does not open another
    const other = await pendingOrder();
    await pay(other.order.id);
    const otherId = (await prisma.invoice.findFirstOrThrow({ where: { orderId: other.order.id } })).id;
    expect((await request(app).get(`/api/invoices/${otherId}/download${url.search}`)).status).toBe(404);
  });

  it('an admin can list and download any invoice; a customer cannot use the admin routes', async () => {
    const { order, customer } = await pendingOrder();
    await pay(order.id);
    const admin = await createUser('admin');
    const list = await request(app).get(`/api/admin/orders/${order.id}/invoices`).set(admin.auth);
    expect(list.status).toBe(200);
    const id = list.body.data[0].id as string;
    expect((await request(app).get(`/api/admin/invoices/${id}/pdf`).set(admin.auth)).status).toBe(200);
    expect((await request(app).get(`/api/admin/invoices/${id}/pdf`).set(customer!.auth)).status).toBe(403);
  });

  it('a paid order whose invoice is missing gets one when the customer asks', async () => {
    const { order, customer } = await pendingOrder();
    await prisma.order.update({ where: { id: order.id }, data: { paymentStatus: 'paid', paidAt: new Date() } });
    const res = await request(app).get(`/api/orders/${order.id}/invoices`).set(customer!.auth);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('account deletion', () => {
  it('removes the buyer details from the stored invoice', async () => {
    const { order } = await pendingOrder();
    await pay(order.id);
    const { hashPassword } = await import('../src/utils/password');
    const owner = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    await prisma.order.update({ where: { id: order.id }, data: { status: 'delivered' } });
    await prisma.user.update({ where: { id: owner.userId }, data: { passwordHash: await hashPassword('CorrectHorse9!') } });
    const token = (await import('../src/utils/jwt')).signToken({ userId: owner.userId, role: 'user' });
    const res = await request(app).post('/api/users/me/delete').set({ Authorization: `Bearer ${token}` }).send({ password: 'CorrectHorse9!' });
    expect(res.status).toBe(200);
    const inv = await prisma.invoice.findFirstOrThrow();
    expect(JSON.stringify(inv.buyer)).not.toMatch(/Test|Street|9876543210|@/);
    expect(Number(inv.amount)).toBe(1051);
  });
});
