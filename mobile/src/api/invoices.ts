import type { InvoiceSummary } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const invoicesApi = {
  forOrder: (orderId: string) => request<InvoiceSummary[]>(`/api/orders/${orderId}/invoices`),
  link: (invoiceId: string) => request<{ url: string; expiresInSeconds: number }>(`/api/invoices/${invoiceId}/link`, { method: 'POST' }),
};
