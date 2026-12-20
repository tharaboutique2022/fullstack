import jwt from 'jsonwebtoken';
import { Prisma, type Invoice, type InvoiceKind } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { AppError } from '../../errors/AppError';
import { logger } from '../../utils/logger';
import { getAllSettings } from '../settings/settings.service';
import {
  allocateDiscount,
  detectIndianState,
  financialYearOf,
  rupees,
  sameState,
  splitTax,
  toPaiseInt,
  type TaxLine,
  type TaxLineInput,
} from './invoice.calc';

export interface InvoiceParty {
  legalName?: string;
  gstin?: string;
  name?: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  state?: string | null;
}

export interface InvoiceTotals {
  subtotal: string;
  discount: string;
  shipping: string;
  platformFee: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  total: string;
  gstRatePercent: number;
  intraState: boolean;
}

export interface InvoiceLine {
  description: string;
  quantity: number;
  gross: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
}

/** Number prefix. Receipts and tax invoices share one sequence per financial year; credit notes have their own. */
const PREFIX = 'TB';

export function formatInvoiceNumber(kind: InvoiceKind, financialYear: string, sequence: number): string {
  const middle = kind === 'credit_note' ? `${PREFIX}/CN` : PREFIX;
  return `${middle}/${financialYear}/${String(sequence).padStart(6, '0')}`;
}

/** Next number for (kind, financial year). Row-locked by the upsert, rolled back with the transaction: no gaps, no duplicates. */
async function nextSequence(tx: Prisma.TransactionClient, kind: InvoiceKind, financialYear: string): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ last_seq: number }>>(Prisma.sql`
    INSERT INTO "invoice_counters" ("kind", "financial_year", "last_seq")
    VALUES (${kind}::"InvoiceKind", ${financialYear}, 1)
    ON CONFLICT ("kind", "financial_year") DO UPDATE SET "last_seq" = "invoice_counters"."last_seq" + 1
    RETURNING "last_seq"`);
  return rows[0].last_seq;
}

function toLines(lines: TaxLine[]): InvoiceLine[] {
  return lines.map((l) => ({
    description: l.description,
    quantity: l.quantity,
    gross: rupees(l.grossPaise),
    taxable: rupees(l.taxablePaise),
    cgst: rupees(l.cgstPaise),
    sgst: rupees(l.sgstPaise),
    igst: rupees(l.igstPaise),
  }));
}

function sum(lines: TaxLine[], pick: (l: TaxLine) => number): number {
  return lines.reduce((a, l) => a + pick(l), 0);
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function sellerSnapshot() {
  const s = await getAllSettings();
  const taxInvoice = !!(s.gstin.trim() && s.legalName.trim() && s.businessAddress.trim() && s.businessState.trim());
  const seller: InvoiceParty = {
    legalName: s.legalName.trim() || env.appName,
    gstin: taxInvoice ? s.gstin.trim() : '',
    address: s.businessAddress.trim(),
    state: s.businessState.trim(),
  };
  return { seller, taxInvoice, rate: Number(s.gstRatePercent) || 0 };
}

/**
 * Issues the invoice (or plain receipt when no GSTIN is configured) for a paid order. Safe to call any number of times
 * and from several places at once: there is one invoice per order, and the number is only used when the invoice is saved.
 */
export async function issueInvoiceForOrder(orderId: string): Promise<Invoice | null> {
  const existing = await prisma.invoice.findFirst({ where: { orderId, kind: 'invoice' } });
  if (existing) return existing;

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, user: { select: { name: true, email: true, deletedAt: true } } },
  });
  if (!order || (order.paymentStatus !== 'paid' && order.paymentStatus !== 'refunded')) return null;

  const { seller, taxInvoice, rate } = await sellerSnapshot();
  const buyerState = detectIndianState(order.shippingAddress);
  const intraState = taxInvoice && sameState(seller.state, buyerState);

  const itemGross = order.items.map((i) => toPaiseInt(i.priceAtOrder) * i.quantity);
  const discountPaise = Math.min(toPaiseInt(order.discountAmount), itemGross.reduce((a, b) => a + b, 0));
  const itemNet = allocateDiscount(itemGross, discountPaise);
  const platformPaise = toPaiseInt(order.platformFee);
  // Shipping is whatever is left of the paid total, so the invoice always equals what the customer paid.
  const totalPaise = toPaiseInt(order.totalAmount);
  const shippingPaise = Math.max(totalPaise - itemNet.reduce((a, b) => a + b, 0) - platformPaise, 0);

  const input: TaxLineInput[] = order.items.map((item, i) => ({
    description: item.variantTitle ? `${item.productName} (${item.variantTitle})` : item.productName,
    quantity: item.quantity,
    grossPaise: itemNet[i],
  }));
  if (shippingPaise > 0) input.push({ description: 'Shipping', quantity: 1, grossPaise: shippingPaise });
  if (platformPaise > 0) input.push({ description: 'Platform fee', quantity: 1, grossPaise: platformPaise });
  const lines = splitTax(input, rate, intraState, taxInvoice);

  const totals: InvoiceTotals = {
    subtotal: rupees(itemGross.reduce((a, b) => a + b, 0)),
    discount: rupees(discountPaise),
    shipping: rupees(shippingPaise),
    platformFee: rupees(platformPaise),
    taxable: rupees(sum(lines, (l) => l.taxablePaise)),
    cgst: rupees(sum(lines, (l) => l.cgstPaise)),
    sgst: rupees(sum(lines, (l) => l.sgstPaise)),
    igst: rupees(sum(lines, (l) => l.igstPaise)),
    total: rupees(sum(lines, (l) => l.grossPaise)),
    gstRatePercent: taxInvoice ? rate : 0,
    intraState,
  };
  const buyer: InvoiceParty = {
    name: order.user.name,
    email: order.user.deletedAt ? null : order.user.email,
    phone: order.contactPhone,
    address: order.shippingAddress,
    state: buyerState,
  };

  try {
    return await prisma.$transaction(async (tx) => {
      const issuedAt = new Date();
      const financialYear = financialYearOf(issuedAt);
      const sequence = await nextSequence(tx, 'invoice', financialYear);
      return tx.invoice.create({
        data: {
          number: formatInvoiceNumber('invoice', financialYear, sequence),
          kind: 'invoice',
          taxInvoice,
          orderId,
          financialYear,
          sequence,
          issuedAt,
          amount: totals.total,
          seller: seller as Prisma.InputJsonValue,
          buyer: buyer as Prisma.InputJsonValue,
          lines: toLines(lines) as unknown as Prisma.InputJsonValue,
          totals: totals as unknown as Prisma.InputJsonValue,
        },
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) return prisma.invoice.findFirst({ where: { orderId, kind: 'invoice' } });
    throw error;
  }
}

/** Credit note for a refunded return, copying seller, buyer and tax treatment from the original invoice. */
export async function issueCreditNoteForReturn(returnRequestId: string): Promise<Invoice | null> {
  const existing = await prisma.invoice.findFirst({ where: { returnRequestId, kind: 'credit_note' } });
  if (existing) return existing;

  const rr = await prisma.returnRequest.findUnique({
    where: { id: returnRequestId },
    include: { items: { include: { orderItem: true } } },
  });
  if (!rr || rr.status !== 'refunded' || rr.refundAmount === null) return null;

  const original = await issueInvoiceForOrder(rr.orderId);
  if (!original) return null;
  const originalTotals = original.totals as unknown as InvoiceTotals;

  const refundPaise = toPaiseInt(rr.refundAmount);
  const input: TaxLineInput[] = rr.items.map((item) => ({
    description: item.orderItem.variantTitle ? `${item.orderItem.productName} (${item.orderItem.variantTitle})` : item.orderItem.productName,
    quantity: item.quantity,
    grossPaise: toPaiseInt(item.refundAmount),
  }));
  const itemsPaise = input.reduce((a, l) => a + l.grossPaise, 0);
  if (refundPaise > itemsPaise) input.push({ description: 'Shipping and platform fee refund', quantity: 1, grossPaise: refundPaise - itemsPaise });
  const lines = splitTax(input, originalTotals.gstRatePercent, originalTotals.intraState, original.taxInvoice);

  const totals: InvoiceTotals = {
    ...originalTotals,
    subtotal: rupees(itemsPaise),
    discount: '0.00',
    shipping: rupees(Math.max(refundPaise - itemsPaise, 0)),
    platformFee: '0.00',
    taxable: rupees(sum(lines, (l) => l.taxablePaise)),
    cgst: rupees(sum(lines, (l) => l.cgstPaise)),
    sgst: rupees(sum(lines, (l) => l.sgstPaise)),
    igst: rupees(sum(lines, (l) => l.igstPaise)),
    total: rupees(sum(lines, (l) => l.grossPaise)),
  };

  try {
    return await prisma.$transaction(async (tx) => {
      const issuedAt = new Date();
      const financialYear = financialYearOf(issuedAt);
      const sequence = await nextSequence(tx, 'credit_note', financialYear);
      return tx.invoice.create({
        data: {
          number: formatInvoiceNumber('credit_note', financialYear, sequence),
          kind: 'credit_note',
          taxInvoice: original.taxInvoice,
          orderId: rr.orderId,
          returnRequestId,
          financialYear,
          sequence,
          issuedAt,
          amount: totals.total,
          seller: original.seller as Prisma.InputJsonValue,
          buyer: original.buyer as Prisma.InputJsonValue,
          lines: toLines(lines) as unknown as Prisma.InputJsonValue,
          totals: totals as unknown as Prisma.InputJsonValue,
        },
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) return prisma.invoice.findFirst({ where: { returnRequestId, kind: 'credit_note' } });
    throw error;
  }
}

/** Never lets an invoice problem break payment or refund handling: it is logged and retried on the next download. */
export async function safeIssueInvoice(orderId: string): Promise<Invoice | null> {
  try {
    return await issueInvoiceForOrder(orderId);
  } catch (error) {
    logger.error('invoice issue failed', { orderId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export async function safeIssueCreditNote(returnRequestId: string): Promise<Invoice | null> {
  try {
    return await issueCreditNoteForReturn(returnRequestId);
  } catch (error) {
    logger.error('credit note issue failed', { returnRequestId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export function serializeInvoice(invoice: Invoice) {
  return {
    id: invoice.id,
    number: invoice.number,
    kind: invoice.kind,
    taxInvoice: invoice.taxInvoice,
    orderId: invoice.orderId,
    issuedAt: invoice.issuedAt.toISOString(),
    amount: invoice.amount.toString(),
  };
}

/** The customer's invoices and credit notes for one of THEIR orders (404 for anyone else's). Issues the invoice if a paid order has none yet. */
export async function listInvoicesForOrder(orderId: string, owner: { userId: string } | 'admin') {
  const order = await prisma.order.findFirst({
    where: { id: orderId, ...(owner === 'admin' ? {} : { userId: owner.userId }) },
    select: { id: true, paymentStatus: true },
  });
  if (!order) throw AppError.notFound('Order not found');
  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') await safeIssueInvoice(orderId);
  const rows = await prisma.invoice.findMany({ where: { orderId }, orderBy: { issuedAt: 'asc' } });
  return rows.map(serializeInvoice);
}

export async function getInvoiceFor(invoiceId: string, owner: { userId: string } | 'admin'): Promise<Invoice> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, ...(owner === 'admin' ? {} : { order: { userId: owner.userId } }) },
  });
  if (!invoice) throw AppError.notFound('Invoice not found');
  return invoice;
}

// ---- Short-lived download links (the app opens them in the phone's browser, which has no login) ----

const DOWNLOAD_PURPOSE = 'invoice-download';

export function signDownloadToken(invoiceId: string): string {
  return jwt.sign({ inv: invoiceId, purpose: DOWNLOAD_PURPOSE }, env.jwtSecret, { expiresIn: '5m' });
}

export function verifyDownloadToken(token: string): string {
  try {
    const claims = jwt.verify(token, env.jwtSecret) as { inv?: string; purpose?: string };
    if (claims.purpose !== DOWNLOAD_PURPOSE || !claims.inv) throw new Error('wrong purpose');
    return claims.inv;
  } catch {
    throw AppError.unauthorized('This download link is invalid or has expired');
  }
}

export async function getInvoiceByToken(token: string): Promise<Invoice> {
  const id = verifyDownloadToken(token);
  const invoice = await prisma.invoice.findUnique({ where: { id } });
  if (!invoice) throw AppError.notFound('Invoice not found');
  return invoice;
}

/** Removes the buyer's personal details from every invoice and credit note of a deleted account. */
export async function scrubBuyerForUser(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.invoice.updateMany({
    where: { order: { userId } },
    data: { buyer: { name: 'Deleted customer', email: null, phone: null, address: null, state: null } },
  });
}
