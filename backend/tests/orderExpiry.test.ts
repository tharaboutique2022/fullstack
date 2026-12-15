import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchPaymentsMock = vi.fn();
const fetchMock = vi.fn();
const captureMock = vi.fn();
vi.mock('razorpay', () => ({
  default: class {
    payments = { refund: vi.fn(), fetch: fetchMock, capture: captureMock };
    orders = { create: vi.fn(), fetchPayments: fetchPaymentsMock };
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
import { expireUnpaidOrders, UNPAID_ORDER_EXPIRY_MINUTES } from '../src/services/orderExpiry.service';
import { addAddress, createCoupon, createProduct, createUser, fillCart, resetDb } from './helpers/db';

beforeEach(async () => {
  await resetDb();
  fetchPaymentsMock.mockReset();
  fetchMock.mockReset();
  captureMock.mockReset();
  notifyOrderUpdate.mockReset();
  fetchPaymentsMock.mockResolvedValue({ items: [] });
});
afterAll(() => prisma.$disconnect());

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

/** Places a real order through the API (so stock and coupon are really held), then backdates it. */
async function placeOrder(opts: { ageMinutes: number; couponCode?: string; stock?: number; txn?: string | null }) {
  const c = await createUser();
  await addAddress(c.user.id);
  const product = await createProduct(500, { stockQuantity: opts.stock ?? 5 });
  await fillCart(c.user.id, product.id, 2);
  const res = await request(app)
    .post('/api/orders')
    .set(c.auth)
    .send({ contactPhone: '9876543210', paymentMethod: 'online', couponCode: opts.couponCode });
  expect(res.status).toBe(201);
  const id = res.body.data.order.id as string;
  await prisma.order.update({
    where: { id },
    data: {
      createdAt: minutesAgo(opts.ageMinutes),
      paymentTxnId: opts.txn === undefined ? 'order_exp_1' : opts.txn,
    },
  });
  return { id, product, user: c.user };
}

describe('expireUnpaidOrders (task 1.8)', () => {
  it('uses a 30 minute window', () => {
    expect(UNPAID_ORDER_EXPIRY_MINUTES).toBe(30);
  });

  it('cancels an abandoned order and restores stock and the coupon use', async () => {
    const coupon = await createCoupon({ maxUses: 3 });
    const { id, product } = await placeOrder({ ageMinutes: 31, couponCode: coupon.code, stock: 5 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(3);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(1);

    const result = await expireUnpaidOrders();

    expect(result).toEqual({ cancelled: 1, paidInstead: 0, skipped: 0 });
    const order = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(order.status).toBe('cancelled');
    expect(order.cancelReason).toBe('Payment not completed');
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(5);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(0);
    expect(await prisma.couponRedemption.count()).toBe(0);
    expect(notifyOrderUpdate).toHaveBeenCalledTimes(1);
  });

  it('leaves orders younger than 30 minutes alone', async () => {
    const { id } = await placeOrder({ ageMinutes: 10 });
    const result = await expireUnpaidOrders();
    expect(result.cancelled).toBe(0);
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
  });

  it('also expires an order whose payment attempt failed', async () => {
    const { id } = await placeOrder({ ageMinutes: 45 });
    await prisma.order.update({ where: { id }, data: { paymentStatus: 'failed' } });
    expect((await expireUnpaidOrders()).cancelled).toBe(1);
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('cancelled');
  });

  it('never touches a paid or already confirmed order', async () => {
    const { id } = await placeOrder({ ageMinutes: 120 });
    await prisma.order.update({ where: { id }, data: { paymentStatus: 'paid', status: 'confirmed' } });
    expect((await expireUnpaidOrders()).cancelled).toBe(0);
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('confirmed');
  });

  it('honours a payment that was captured at Razorpay (late payment) instead of cancelling', async () => {
    const { id, product } = await placeOrder({ ageMinutes: 40, stock: 5 });
    const order = await prisma.order.findUniqueOrThrow({ where: { id } });
    fetchPaymentsMock.mockResolvedValue({
      items: [{ id: 'pay_late', status: 'captured', amount: Math.round(Number(order.totalAmount) * 100), currency: 'INR' }],
    });

    const result = await expireUnpaidOrders();

    expect(result).toEqual({ cancelled: 0, paidInstead: 1, skipped: 0 });
    const saved = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(saved.status).toBe('confirmed');
    expect(saved.paymentStatus).toBe('paid');
    expect(saved.paymentRef).toBe('pay_late');
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(3);
  });

  it('captures an authorized payment before deciding (never cancels a paying customer)', async () => {
    const { id } = await placeOrder({ ageMinutes: 40 });
    const order = await prisma.order.findUniqueOrThrow({ where: { id } });
    const amount = Math.round(Number(order.totalAmount) * 100);
    fetchPaymentsMock.mockResolvedValue({ items: [{ id: 'pay_auth', status: 'authorized', amount, currency: 'INR' }] });
    captureMock.mockResolvedValue({});
    fetchMock.mockResolvedValue({ id: 'pay_auth', status: 'captured', amount, currency: 'INR' });

    expect((await expireUnpaidOrders()).paidInstead).toBe(1);
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).paymentStatus).toBe('paid');
  });

  it('does not cancel when Razorpay cannot be reached (retried next run)', async () => {
    const { id, product } = await placeOrder({ ageMinutes: 60, stock: 5 });
    fetchPaymentsMock.mockRejectedValue(new Error('network down'));

    const result = await expireUnpaidOrders();

    expect(result).toEqual({ cancelled: 0, paidInstead: 0, skipped: 1 });
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('pending');
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(3);

    fetchPaymentsMock.mockResolvedValue({ items: [] });
    expect((await expireUnpaidOrders()).cancelled).toBe(1);
  });

  it('cancels an order that never started a payment without calling Razorpay', async () => {
    const { id } = await placeOrder({ ageMinutes: 50, txn: null });
    expect((await expireUnpaidOrders()).cancelled).toBe(1);
    expect(fetchPaymentsMock).not.toHaveBeenCalled();
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('cancelled');
  });

  it('is idempotent: a second run restores nothing twice', async () => {
    const { product } = await placeOrder({ ageMinutes: 50, stock: 5 });
    await expireUnpaidOrders();
    await expireUnpaidOrders();
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(5);
  });

  it('a payment that lands after expiry is refunded by the webhook path (order stays cancelled)', async () => {
    // covered in webhook.test.ts ("refunds a late payment that lands on an already cancelled order")
    const { id } = await placeOrder({ ageMinutes: 50 });
    await expireUnpaidOrders();
    expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('cancelled');
  });
});
