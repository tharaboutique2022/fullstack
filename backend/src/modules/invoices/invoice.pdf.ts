import PDFDocument from 'pdfkit';
import type { Invoice } from '@prisma/client';
import { env } from '../../config/env';
import type { InvoiceLine, InvoiceParty, InvoiceTotals } from './invoice.service';

const money = (v: string) => `Rs. ${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function title(invoice: Invoice): string {
  if (invoice.kind === 'credit_note') return invoice.taxInvoice ? 'CREDIT NOTE' : 'REFUND RECEIPT';
  return invoice.taxInvoice ? 'TAX INVOICE' : 'RECEIPT';
}

/** Renders one invoice, receipt or credit note as a PDF (Helvetica, so the rupee sign is written "Rs."). */
export function renderInvoicePdf(invoice: Invoice): Promise<Buffer> {
  const seller = invoice.seller as unknown as InvoiceParty;
  const buyer = invoice.buyer as unknown as InvoiceParty;
  const lines = invoice.lines as unknown as InvoiceLine[];
  const totals = invoice.totals as unknown as InvoiceTotals;
  const tax = invoice.taxInvoice;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${title(invoice)} ${invoice.number}`, Producer: env.appName } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(18).text(seller.legalName || env.appName);
    doc.font('Helvetica').fontSize(9);
    if (seller.address) doc.text(seller.address);
    if (tax && seller.gstin) doc.text(`GSTIN: ${seller.gstin}`);
    if (tax && seller.state) doc.text(`State: ${seller.state}`);

    doc.moveDown().font('Helvetica-Bold').fontSize(14).text(title(invoice), { align: 'right' });
    doc.font('Helvetica').fontSize(10);
    doc.text(`Number: ${invoice.number}`, { align: 'right' });
    doc.text(`Date: ${invoice.issuedAt.toISOString().slice(0, 10)}`, { align: 'right' });

    doc.moveDown().font('Helvetica-Bold').fontSize(10).text(invoice.kind === 'credit_note' ? 'Refunded to' : 'Billed to');
    doc.font('Helvetica').fontSize(9);
    if (buyer.name) doc.text(buyer.name);
    if (buyer.address) doc.text(buyer.address);
    if (buyer.phone) doc.text(`Phone: ${buyer.phone}`);
    if (tax && buyer.state) doc.text(`Place of supply: ${buyer.state}`);

    // Table
    const cols = tax
      ? [{ k: 'description', t: 'Item', x: 40, w: 190 }, { k: 'quantity', t: 'Qty', x: 230, w: 30 }, { k: 'gross', t: 'Amount', x: 260, w: 70 }, { k: 'taxable', t: 'Taxable', x: 330, w: 70 }, { k: 'tax', t: totals.intraState ? 'CGST+SGST' : 'IGST', x: 400, w: 70 }]
      : [{ k: 'description', t: 'Item', x: 40, w: 330 }, { k: 'quantity', t: 'Qty', x: 370, w: 40 }, { k: 'gross', t: 'Amount', x: 410, w: 90 }];
    let y = doc.moveDown().y + 6;
    doc.font('Helvetica-Bold').fontSize(9);
    for (const c of cols) doc.text(c.t, c.x, y, { width: c.w, align: c.k === 'description' ? 'left' : 'right' });
    y += 16;
    doc.moveTo(40, y - 3).lineTo(555, y - 3).stroke();
    doc.font('Helvetica');
    for (const line of lines) {
      const cell: Record<string, string> = {
        description: line.description,
        quantity: String(line.quantity),
        gross: money(line.gross),
        taxable: money(line.taxable),
        tax: money(String(Number(line.cgst) + Number(line.sgst) + Number(line.igst))),
      };
      const height = doc.heightOfString(cell.description, { width: cols[0].w });
      if (y + height > 740) {
        doc.addPage();
        y = 40;
      }
      for (const c of cols) doc.text(cell[c.k], c.x, y, { width: c.w, align: c.k === 'description' ? 'left' : 'right' });
      y += Math.max(height, 12) + 4;
    }
    doc.moveTo(40, y).lineTo(555, y).stroke();
    y += 8;

    const row = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9);
      doc.text(label, 300, y, { width: 150, align: 'right' });
      doc.text(value, 455, y, { width: 100, align: 'right' });
      y += bold ? 18 : 14;
    };
    if (invoice.kind === 'invoice') {
      row('Items subtotal', money(totals.subtotal));
      if (Number(totals.discount) > 0) row('Discount', `- ${money(totals.discount)}`);
      if (Number(totals.shipping) > 0) row('Shipping', money(totals.shipping));
      if (Number(totals.platformFee) > 0) row('Platform fee', money(totals.platformFee));
    }
    if (tax) {
      row('Taxable value', money(totals.taxable));
      if (totals.intraState) {
        row(`CGST @ ${totals.gstRatePercent / 2}%`, money(totals.cgst));
        row(`SGST @ ${totals.gstRatePercent / 2}%`, money(totals.sgst));
      } else {
        row(`IGST @ ${totals.gstRatePercent}%`, money(totals.igst));
      }
    }
    row(invoice.kind === 'credit_note' ? 'Total refunded' : 'Total paid', money(totals.total), true);

    doc.font('Helvetica').fontSize(8).fillColor('#555555');
    doc.text(
      tax ? 'Prices are inclusive of GST. This is a computer-generated document.' : 'This is a payment receipt, not a GST tax invoice. Computer-generated.',
      40,
      Math.max(y + 24, 760),
      { width: 515 }
    );
    doc.end();
  });
}
