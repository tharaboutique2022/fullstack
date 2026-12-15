import { request } from '@/lib/apiClient';

export interface PaymentIssue {
  id: string;
  kind: string;
  label: string;
  entityType: 'order' | 'booking' | null;
  entityId: string | null;
  razorpayPaymentId: string | null;
  amount: number | null;
  detail: string;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface PaymentIssueList {
  items: PaymentIssue[];
  total: number;
  page: number;
  limit: number;
}

export interface ReconciliationRunSummary {
  id: string;
  trigger: 'scheduled' | 'manual';
  startedAt: string;
  finishedAt: string | null;
  windowFrom: string;
  windowTo: string;
  paymentsChecked: number;
  refundsChecked: number;
  openIssues: number;
  newIssues: number;
  error: string | null;
}

export const reconciliationApi = {
  issues: (status: 'open' | 'resolved') =>
    request<PaymentIssueList>(`/api/admin/reconciliation/issues?status=${status}&limit=100`),
  latest: () => request<ReconciliationRunSummary | null>('/api/admin/reconciliation/latest'),
  run: () => request<{ openIssues: number; newIssues: number }>('/api/admin/reconciliation/run', { method: 'POST' }),
};
