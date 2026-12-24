import type { ReturnReasonType, ReturnRequest, ReturnStatus } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export interface ReturnList {
  items: ReturnRequest[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

const post = <T>(id: string, step: string, body: object = {}) =>
  request<T>(`/api/admin/returns/${id}/${step}`, { method: 'POST', body: JSON.stringify(body) });

export const returnsApi = {
  list: (status?: ReturnStatus, page = 1, search?: string) => {
    const query = new URLSearchParams({ page: String(page), limit: '20' });
    if (status) query.set('status', status);
    if (search) query.set('search', search);
    return request<ReturnList>(`/api/admin/returns?${query.toString()}`);
  },
  get: (id: string) => request<ReturnRequest>(`/api/admin/returns/${id}`),
  approve: (id: string, body: { note?: string; reasonType?: ReturnReasonType }) => post<ReturnRequest>(id, 'approve', body),
  reject: (id: string, note: string) => post<ReturnRequest>(id, 'reject', { note }),
  receive: (id: string, body: { restock: boolean; note?: string }) => post<ReturnRequest>(id, 'receive', body),
  refund: (id: string, body: { includeShipping?: boolean }) => post<ReturnRequest>(id, 'refund', body),
  close: (id: string, note: string) => post<ReturnRequest>(id, 'close', { note }),
};
