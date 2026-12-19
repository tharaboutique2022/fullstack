import crypto from 'crypto';
import { reportError } from '../../observability/sentry';
import Razorpay from 'razorpay';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { logger } from '../../utils/logger';
import { assertRazorpayConfigured } from './razorpay.config';
import { AppError } from '../../errors/AppError';
import { completeRefund, failRefund, reserveRefund, round2 } from './refund.ledger';

let client: Razorpay | null = null;

function getClient(): Razorpay {
  assertRazorpayConfigured();
  if (!client) {
    client = new Razorpay({
      key_id: env.razorpay.keyId,
      key_secret: env.razorpay.keySecret,
    });
  }
  return client;
}

export async function createRazorpayOrder(input: {
  amountPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}) {
  const razorpay = getClient();
  return razorpay.orders.create({
    amount: input.amountPaise,
    currency: 'INR',
    receipt: input.receipt.slice(0, 40),
    notes: input.notes,
  });
}

/** Verifies the X-Razorpay-Signature header of a webhook against the raw request body. */
export function verifyRazorpayWebhookSignature(rawBody: Buffer | string, signature: string | undefined): boolean {
  const secret = env.razorpay.webhookSecret;
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyRazorpaySignature(
  razorpayOrderId: string,
  razorpayPaymentId: string,
  razorpaySignature: string
): boolean {
  assertRazorpayConfigured();
  const body = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expected = Buffer.from(
    crypto.createHmac('sha256', env.razorpay.keySecret).update(body).digest('hex'),
    'utf8'
  );
  const received = Buffer.from(razorpaySignature ?? '', 'utf8');
  // timingSafeEqual throws on different lengths, and a length mismatch is not a secret.
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

export async function fetchRazorpayPayment(razorpayPaymentId: string) {
  const razorpay = getClient();
  return razorpay.payments.fetch(razorpayPaymentId);
}

export async function captureRazorpayPayment(
  razorpayPaymentId: string,
  amountPaise: number,
  currency: string
) {
  const razorpay = getClient();
  return razorpay.payments.capture(razorpayPaymentId, amountPaise, currency);
}

export async function fetchRazorpayOrderPayments(razorpayOrderId: string) {
  const razorpay = getClient();
  return razorpay.orders.fetchPayments(razorpayOrderId);
}

export interface RazorpayPaymentRow {
  id: string;
  order_id?: string | null;
  amount: number | string;
  currency: string;
  status: string;
  refund_status?: string | null;
  amount_refunded?: number | string | null;
  created_at: number;
}

export interface RazorpayRefundRow {
  id: string;
  payment_id: string;
  amount: number | string;
  status?: string;
  created_at: number;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 100; // 10 000 rows per window is far beyond this shop's volume; stop rather than loop forever

async function listAll<T>(fetchPage: (skip: number) => Promise<{ items?: T[] }>): Promise<T[]> {
  const all: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { items = [] } = await fetchPage(page * PAGE_SIZE);
    all.push(...items);
    if (items.length < PAGE_SIZE) break;
  }
  return all;
}

/** Every payment Razorpay recorded between two instants (used by the reconciliation job). */
export async function listRazorpayPayments(from: Date, to: Date): Promise<RazorpayPaymentRow[]> {
  const razorpay = getClient();
  return listAll<RazorpayPaymentRow>(
    (skip) =>
      razorpay.payments.all({
        from: Math.floor(from.getTime() / 1000),
        to: Math.floor(to.getTime() / 1000),
        count: PAGE_SIZE,
        skip,
      }) as unknown as Promise<{ items?: RazorpayPaymentRow[] }>
  );
}

/** Every refund Razorpay created between two instants. */
export async function listRazorpayRefunds(from: Date, to: Date): Promise<RazorpayRefundRow[]> {
  const razorpay = getClient();
  return listAll<RazorpayRefundRow>(
    (skip) =>
      razorpay.refunds.all({
        from: Math.floor(from.getTime() / 1000),
        to: Math.floor(to.getTime() / 1000),
        count: PAGE_SIZE,
        skip,
      }) as unknown as Promise<{ items?: RazorpayRefundRow[] }>
  );
}

export async function createRazorpayRefund(
  paymentId: string,
  amountInr: number,
  options: { receipt?: string; notes?: Record<string, string> } = {}
) {
  const razorpay = getClient();
  return razorpay.payments.refund(paymentId, {
    amount: Math.round(amountInr * 100),
    receipt: options.receipt?.slice(0, 40),
    notes: options.notes,
  });
}

type RefundableEntity = {
  id: string;
  kind: 'order' | 'booking';
  number: string;
  paymentRef: string | null;
  refundId: string | null;
};

/**
 * Refunds (all or part of) a paid order/booking through the refund ledger.
 *  - Without `returnRequestId` it is the legacy full-refund flow and is idempotent: it does nothing once `refundId` is set.
 *  - The amount is reserved with a conditional update first, so refunds can never add up to more than was paid.
 *  - It never swallows failures: on error the message is stored in refundError, the reservation is released and the
 *    error is logged.
 * Returns true if the amount is refunded (now or previously).
 */
export async function refundPayment(
  entity: RefundableEntity,
  amountInr: number,
  options: { returnRequestId?: string } = {}
): Promise<boolean> {
  if (!options.returnRequestId && entity.refundId) return true;

  const amount = round2(amountInr);
  const saveError = async (message: string) => {
    if (entity.kind === 'order') await prisma.order.update({ where: { id: entity.id }, data: { refundError: message } });
    else await prisma.booking.update({ where: { id: entity.id }, data: { refundError: message } });
  };

  if (!entity.paymentRef) {
    const message = 'No Razorpay payment reference on record; refund must be done manually';
    reportError(new Error(message), { area: 'refund', extra: { kind: entity.kind, number: entity.number } });
    await saveError(message);
    return false;
  }

  const reservation = await reserveRefund(entity.kind, entity.id, amount, options.returnRequestId);
  if (!reservation.ok) {
    if (reservation.reason === 'duplicate') {
      throw AppError.conflict('A refund for this return is already in progress or done');
    }
    if (options.returnRequestId) {
      throw AppError.badRequest('This refund is more than the amount still available to refund on the order');
    }
    // Legacy full refund: nothing left to give back means it is already refunded.
    const fresh =
      entity.kind === 'order'
        ? await prisma.order.findUnique({ where: { id: entity.id }, select: { paymentStatus: true } })
        : await prisma.booking.findUnique({ where: { id: entity.id }, select: { paymentStatus: true } });
    return fresh?.paymentStatus === 'refunded';
  }

  try {
    const refund = await createRazorpayRefund(entity.paymentRef, amount, {
      receipt: `refund-${entity.number}`,
      notes: { [`${entity.kind}Id`]: entity.id, [`${entity.kind}Number`]: entity.number, refundRowId: reservation.refundId },
    });
    await completeRefund(reservation.refundId, refund.id, 'issued');
    return true;
  } catch (error) {
    const message = formatRazorpayError(error);
    reportError(new Error(message), { area: 'refund', extra: { kind: entity.kind, number: entity.number } });
    await failRefund(reservation.refundId, message);
    return false;
  }
}

export function formatRazorpayError(error: unknown): string {
  if (error && typeof error === 'object') {
    const razorpayError = error as {
      error?: { description?: string; reason?: string };
      description?: string;
      message?: string;
    };

    const description = razorpayError.error?.description ?? razorpayError.description;
    if (description) {
      if (description.toLowerCase().includes('authentication failed')) {
        return 'Razorpay authentication failed. Check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env (use Test Mode keys from dashboard.razorpay.com → Settings → API Keys).';
      }
      return description;
    }

    if (razorpayError.message) {
      return razorpayError.message;
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Payment initiation failed';
}
