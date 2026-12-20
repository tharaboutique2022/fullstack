import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { InvoiceSummary } from '@ecomm/shared/api.types';
import { env } from '@/config/env';
import { request } from '@/lib/apiClient';
import { getToken } from '@/lib/authStorage';

async function openPdf(id: string) {
  const res = await fetch(`${env.apiBaseUrl}/api/admin/invoices/${id}/pdf`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
  if (!res.ok) throw new Error('Could not load the document');
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const label = (d: InvoiceSummary) => (d.kind === 'credit_note' ? (d.taxInvoice ? 'Credit note' : 'Refund receipt') : d.taxInvoice ? 'Tax invoice' : 'Receipt');

/** Invoices, receipts and credit notes of one order, opened as PDFs. */
export function OrderInvoices({ orderId }: { orderId: string }) {
  const { data } = useQuery({ queryKey: ['adminOrderInvoices', orderId], queryFn: () => request<InvoiceSummary[]>(`/api/admin/orders/${orderId}/invoices`) });
  const [error, setError] = useState('');
  if (!data?.length) return null;
  return (
    <>
      <h4 style={{ marginTop: 16 }}>Invoices</h4>
      <ul>
        {data.map((d) => (
          <li key={d.id}>
            <button type="button" className="btn btn-secondary" onClick={() => openPdf(d.id).catch((e: Error) => setError(e.message))}>
              {label(d)} {d.number}
            </button>{' '}
            <span className="muted">₹{d.amount}</span>
          </li>
        ))}
      </ul>
      {error && <p style={{ color: '#b91c1c' }}>{error}</p>}
    </>
  );
}
