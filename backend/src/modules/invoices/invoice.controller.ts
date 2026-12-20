import type { Request, Response } from 'express';
import type { Invoice } from '@prisma/client';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getRouteParam } from '../../utils/routeParams';
import { env } from '../../config/env';
import { renderInvoicePdf } from './invoice.pdf';
import * as invoiceService from './invoice.service';

async function sendPdf(res: Response, invoice: Invoice): Promise<void> {
  const pdf = await renderInvoicePdf(invoice);
  res
    .status(200)
    .setHeader('Content-Type', 'application/pdf')
    .setHeader('Content-Disposition', `attachment; filename="${invoice.number.replace(/\//g, '-')}.pdf"`)
    .setHeader('Cache-Control', 'private, no-store')
    .send(pdf);
}

/** GET /api/orders/:id/invoices: the signed-in customer's own order only. */
export const listMyOrderInvoices = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await invoiceService.listInvoicesForOrder(getRouteParam(req.params.id), { userId: req.user!.id }));
});

/** POST /api/invoices/:id/link: a 5 minute download link for one of the customer's own invoices. */
export const createDownloadLink = asyncHandler(async (req: Request, res: Response) => {
  const invoice = await invoiceService.getInvoiceFor(getRouteParam(req.params.id), { userId: req.user!.id });
  const token = invoiceService.signDownloadToken(invoice.id);
  sendSuccess(res, { url: `${env.appPublicUrl.replace(/\/$/, '')}/api/invoices/${invoice.id}/download?t=${encodeURIComponent(token)}`, expiresInSeconds: 300 });
});

/** GET /api/invoices/:id/download?t=...: public, authorised by the signed link only. */
export const downloadWithLink = asyncHandler(async (req: Request, res: Response) => {
  const token = typeof req.query.t === 'string' ? req.query.t : '';
  const invoice = await invoiceService.getInvoiceByToken(token);
  if (invoice.id !== getRouteParam(req.params.id)) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Invoice not found' } });
    return;
  }
  await sendPdf(res, invoice);
});

export const listAdminOrderInvoices = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await invoiceService.listInvoicesForOrder(getRouteParam(req.params.id), 'admin'));
});

export const adminInvoicePdf = asyncHandler(async (req: Request, res: Response) => {
  await sendPdf(res, await invoiceService.getInvoiceFor(getRouteParam(req.params.id), 'admin'));
});
