import type { Invoice } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { sendInvoiceEmail } from '../../services/email.service';
import { renderInvoicePdf } from './invoice.pdf';

/** Emails the invoice PDF. Fire and forget: a mail problem must never affect the payment. */
export async function emailInvoice(invoice: Invoice, to: string, orderNumber: string): Promise<void> {
  try {
    const pdf = await renderInvoicePdf(invoice);
    const noun = invoice.kind === 'credit_note' ? 'credit note' : invoice.taxInvoice ? 'tax invoice' : 'receipt';
    await sendInvoiceEmail(
      to,
      `${env.appName} ${noun} ${invoice.number}`,
      `Thank you for shopping with ${env.appName}. Your ${noun} for order ${orderNumber} is attached.`,
      { filename: `${invoice.number.replace(/\//g, '-')}.pdf`, content: pdf }
    );
  } catch (error) {
    logger.error('invoice email failed', { invoiceId: invoice.id, error: error instanceof Error ? error.message : String(error) });
  }
}
