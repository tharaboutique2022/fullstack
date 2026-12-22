import type { BroadcastSegment } from '@ecomm/shared';
import type { PaginatedResult } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';
import { buildQuery } from '@/lib/query';

export interface BroadcastRow {
  id: string;
  title: string;
  body: string;
  segment: BroadcastSegment;
  alsoInApp: boolean;
  status: 'sending' | 'sent' | 'failed';
  recipientCount: number;
  processedCount: number;
  deviceCount: number;
  inAppCount: number;
  error: string | null;
  createdAt: string;
}

export interface BroadcastMessage {
  title: string;
  body: string;
}

export const broadcastsApi = {
  list: (page: number) => request<PaginatedResult<BroadcastRow>>(`/api/admin/broadcasts${buildQuery({ page })}`),
  preview: (segment: BroadcastSegment) =>
    request<{ recipients: number }>('/api/admin/broadcasts/preview', { method: 'POST', body: JSON.stringify({ segment }) }),
  test: (message: BroadcastMessage) =>
    request<{ devices: number }>('/api/admin/broadcasts/test', { method: 'POST', body: JSON.stringify(message) }),
  send: (body: BroadcastMessage & { segment: BroadcastSegment; alsoInApp: boolean }) =>
    request<{ id: string }>('/api/admin/broadcasts', { method: 'POST', body: JSON.stringify(body) }),
};
