import { beforeEach, describe, expect, it, vi } from 'vitest';

const rz = vi.hoisted(() => ({
  payments: [] as Record<string, unknown>[],
  refunds: [] as Record<string, unknown>[],
  fetch: vi.fn(),
  allPayments: vi.fn(),
}));
vi.mock('razorpay', () => ({
  default: class {
    payments = {
      refund: vi.fn(),
      capture: vi.fn(),
      fetch: (...args: unknown[]) => rz.fetch(...args),
      all: (...args: unknown[]) => rz.allPayments(...args),
    };
    refunds = { all: async () => ({ items: rz.refunds }) };
    orders = { create: vi.fn(), fetchPayments: vi.fn() };
  },
}));
const sendEmail = vi.hoisted(() => vi.fn(async () => ({ sent: true })));
vi.mock('../src/services/email.service', () => ({
  sendEmail,
  sendPasswordResetEmail: vi.fn(),
  sendOrderUpdateEmail: vi.fn(),
  sendBookingUpdateEmail: vi.fn(),
}));

import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/config/prisma';
import { resetRateLimits } from '../src/middleware/rateLimit';
import { msUntilNextRun, runReconciliation } from '../src/services/reconciliation.service';
import { createBooking, createPaidOrder, createUser, resetDb } from './helpers/db';

const MIN = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN);
const unix = (minutes: number) => Math.floor((Date.now() - minutes * MIN) / 1000);

function payment(id: string, over: Record<string, unknown> = {}) {
  return { id, order_id: `order_${id}`, amount: 118000, currency: 'INR', status: 'captured', refund_status: null, amount_refunded: 0, created_at: unix(120), ...over };
}

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  rz.payments = [];
  rz.refunds = [];
  rz.fetch.mockReset();
  rz.allPayments.mockReset();
  rz.allPayments.mockImplementation(async () => ({ items: rz.payments }));
  sendEmail.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

async function seedMismatches() {
  const { user } = await createUser();

  // healthy: captured at Razorpay, paid here
  await createPaidOrder(user.id, { paymentRef: 'pay_ok', paymentTxnId: 'order_pay_ok', paidAt: ago(60) });
  rz.payments.push(payment('pay_ok'));

  // 1. captured at Razorpay, no paid order/booking
  rz.payments.push(payment('pay_orphan'));
  rz.payments.push(payment('pay_young', { created_at: unix(5) })); // too fresh to judge
  rz.payments.push(payment('pay_returned', { status: 'refunded', refund_status: 'full', amount_refunded: 118000 })); // money already returned

  // 2. paid here, but not captured at Razorpay
  const failedOrder = await createPaidOrder(user.id, { paymentRef: 'pay_failed', paymentTxnId: 'order_pay_failed', paidAt: ago(120) });
  rz.fetch.mockImplementation(async (id: string) => {
    if (id === 'pay_failed') return payment('pay_failed', { status: 'failed' });
    throw new Error('The id provided does not exist');
  });
  const goneOrder = await createPaidOrder(user.id, { paymentRef: 'pay_gone', paymentTxnId: 'order_pay_gone', paidAt: ago(120) });
  const paidBooking = await createBooking(user.id, { paymentStatus: 'paid', paymentRef: null, paidAt: ago(120), status: 'confirmed' });

  // 3. cancelled after payment, never refunded (old enough to judge)
  const cancelled = await createPaidOrder(user.id, { status: 'cancelled', paymentRef: 'pay_cancel', paymentTxnId: 'order_pay_cancel', paidAt: ago(300), updatedAt: ago(200) });
  rz.payments.push(payment('pay_cancel', { created_at: unix(300) }));
  // ...but a cancelled+paid order that was only just cancelled is still being refunded
  await createPaidOrder(user.id, { status: 'cancelled', paymentRef: 'pay_justnow', paymentTxnId: 'order_pay_justnow', paidAt: ago(300), updatedAt: ago(2) });
  rz.payments.push(payment('pay_justnow', { created_at: unix(300) }));

  // 4. refund attempt failed
  const refundErr = await createPaidOrder(user.id, { refundError: 'Refund window expired', paymentRef: 'pay_referr', paymentTxnId: 'order_pay_referr', paidAt: ago(300), status: 'cancelled', updatedAt: ago(200) });
  rz.payments.push(payment('pay_referr', { created_at: unix(300) }));

  // 5. duplicate payment not refunded, and one that was
  await prisma.extraPaymentRefund.create({ data: { paymentId: 'pay_extra', orderId: cancelled.id, amount: 1180, error: 'gateway down' } });
  await prisma.extraPaymentRefund.create({ data: { paymentId: 'pay_extra_done', orderId: cancelled.id, amount: 1180, refundId: 'rfnd_done', refundedAt: new Date() } });
  rz.payments.push(payment('pay_extra'), payment('pay_extra_done'));

  // 6. refunds at Razorpay vs what we recorded
  await createPaidOrder(user.id, { paymentRef: 'pay_refunded_at_rzp', paymentTxnId: 'order_pay_rr', paidAt: ago(200) });
  rz.payments.push(payment('pay_refunded_at_rzp', { status: 'refunded', refund_status: 'full', amount_refunded: 118000 }));
  rz.refunds.push({ id: 'rfnd_norecord', payment_id: 'pay_refunded_at_rzp', amount: 118000, status: 'processed', created_at: unix(100) });
  await createPaidOrder(user.id, { status: 'cancelled', paymentStatus: 'refunded', refundId: 'rfnd_fine', paymentRef: 'pay_fine', paymentTxnId: 'order_pay_fine', paidAt: ago(200) });
  rz.payments.push(payment('pay_fine', { status: 'refunded', refund_status: 'full', amount_refunded: 118000 }));
  rz.refunds.push({ id: 'rfnd_fine', payment_id: 'pay_fine', amount: 118000, status: 'processed', created_at: unix(100) });
  rz.refunds.push({ id: 'rfnd_stranger', payment_id: 'pay_unknown', amount: 5000, status: 'processed', created_at: unix(100) });
  rz.refunds.push({ id: 'rfnd_bad', payment_id: 'pay_fine', amount: 5000, status: 'failed', created_at: unix(100) });

  return { cancelled, refundErr, paidBooking, failedOrder, goneOrder };
}

describe('reconciliation: flags exactly the mismatches', () => {
  it('creates one issue per mismatch and none for healthy records', async () => {
    const { cancelled, refundErr, paidBooking, failedOrder, goneOrder } = await seedMismatches();
    const outcome = await runReconciliation({ trigger: 'manual' });

    const issues = await prisma.paymentIssue.findMany({ where: { resolvedAt: null } });
    const keys = issues.map((i) => i.dedupeKey);
    const expected = [
      'captured_no_paid_entity:pay_orphan',
      `cancelled_paid_no_refund:order:${cancelled.id}`,
      `refund_error:order:${refundErr.id}`,
      `paid_no_captured_payment:booking:${paidBooking.id}`,
      `paid_no_captured_payment:order:${failedOrder.id}`,
      `paid_no_captured_payment:order:${goneOrder.id}`,
      'extra_payment_not_refunded:pay_extra',
      'refund_not_recorded:rfnd_norecord',
      'refund_unmatched:rfnd_stranger',
      'refund_failed_at_razorpay:rfnd_bad',
    ];
    expect(keys.sort()).toEqual(expected.sort());

    const kinds = issues.map((i) => i.kind).sort();
    expect(kinds.filter((k) => k === 'paid_no_captured_payment')).toHaveLength(3); // failed payment, vanished payment, booking without reference
    expect(kinds.filter((k) => k === 'captured_no_paid_entity')).toHaveLength(1);
    expect(issues).toHaveLength(10);
    expect(outcome.openIssues).toBe(10);
    expect(outcome.newIssues).toBe(10);
    expect(outcome.paymentsChecked).toBe(rz.payments.length);
    expect(outcome.refundsChecked).toBe(rz.refunds.length);
  });

  it('does not flag healthy data at all', async () => {
    const { user } = await createUser();
    await createPaidOrder(user.id, { paymentRef: 'pay_ok', paymentTxnId: 'order_pay_ok', paidAt: ago(60) });
    rz.payments.push(payment('pay_ok'));
    const outcome = await runReconciliation({ trigger: 'scheduled' });
    expect(outcome.openIssues).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('is repeatable: a second run adds nothing, and fixing an item resolves its issue', async () => {
    const { cancelled } = await seedMismatches();
    await runReconciliation({ trigger: 'manual' });
    const second = await runReconciliation({ trigger: 'manual' });
    expect(second.newIssues).toBe(0);
    expect(second.openIssues).toBe(10);
    expect(await prisma.paymentIssue.count()).toBe(10);

    await prisma.order.update({ where: { id: cancelled.id }, data: { paymentStatus: 'refunded', refundId: 'rfnd_manual' } });
    const third = await runReconciliation({ trigger: 'manual' });
    expect(third.openIssues).toBe(9);
    const resolved = await prisma.paymentIssue.findUnique({ where: { dedupeKey: `cancelled_paid_no_refund:order:${cancelled.id}` } });
    expect(resolved?.resolvedAt).not.toBeNull();
  });
});

describe('reconciliation: owner e-mail', () => {
  it('scheduled run with issues sends one e-mail to the owner, with no customer data', async () => {
    await seedMismatches();
    const outcome = await runReconciliation({ trigger: 'scheduled' });
    expect(outcome.emailSent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(mail.to).toBe('owner@test.local');
    expect(mail.subject).toMatch(/10 payment issues/);
    expect(mail.text).not.toMatch(/@test\.local/);
  });

  it('manual runs never send e-mail', async () => {
    await seedMismatches();
    await runReconciliation({ trigger: 'manual' });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('a scheduled run that cannot reach Razorpay records the error and tells the owner', async () => {
    rz.allPayments.mockRejectedValue(new Error('Razorpay unreachable'));
    await expect(runReconciliation({ trigger: 'scheduled' })).rejects.toThrow('Razorpay unreachable');
    const run = await prisma.reconciliationRun.findFirstOrThrow();
    expect(run.error).toContain('Razorpay unreachable');
    expect(run.finishedAt).not.toBeNull();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((sendEmail.mock.calls[0][0] as { subject: string }).subject).toMatch(/could not run/);
  });

  it('refuses to start while another run is in progress', async () => {
    await prisma.reconciliationRun.create({ data: { trigger: 'manual', windowFrom: ago(100), windowTo: new Date() } });
    await expect(runReconciliation({ trigger: 'manual' })).rejects.toThrow(/already in progress/);
  });
});

describe('admin API', () => {
  it('lists open issues, shows the latest run and runs now (admin only)', async () => {
    await seedMismatches();
    const admin = await createUser('admin');
    const customer = await createUser('user');

    expect((await request(app).get('/api/admin/reconciliation/issues').set(customer.auth)).status).toBe(403);
    expect((await request(app).post('/api/admin/reconciliation/run').set(customer.auth)).status).toBe(403);
    expect((await request(app).get('/api/admin/reconciliation/issues')).status).toBe(401);

    const run = await request(app).post('/api/admin/reconciliation/run').set(admin.auth);
    expect(run.status).toBe(200);
    expect(run.body.data.openIssues).toBe(10);

    const list = await request(app).get('/api/admin/reconciliation/issues').set(admin.auth);
    expect(list.status).toBe(200);
    expect(list.body.data.total).toBe(10);
    expect(list.body.data.items[0]).toHaveProperty('label');

    const latest = await request(app).get('/api/admin/reconciliation/latest').set(admin.auth);
    expect(latest.body.data.openIssues).toBe(10);
    expect(latest.body.data.error).toBeNull();
  });
});

describe('schedule', () => {
  it('runs next at 02:30 UTC', () => {
    const before = new Date(Date.UTC(2026, 11, 17, 1, 0));
    expect(msUntilNextRun(before)).toBe(90 * MIN);
    const after = new Date(Date.UTC(2026, 11, 17, 3, 0));
    expect(msUntilNextRun(after)).toBe(23.5 * 60 * MIN);
  });
});
