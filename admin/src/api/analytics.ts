import { request } from '@/lib/apiClient';
import { buildQuery } from '@/lib/query';

export type Grouping = 'day' | 'week' | 'month';

export interface AnalyticsSummary {
  revenue: number;
  refunds: number;
  paidOrders: number;
  averageOrderValue: number;
  newCustomers: number;
}

export interface Analytics {
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  summary: AnalyticsSummary;
  previousSummary: AnalyticsSummary;
  series: Array<{ period: string; revenue: number; orders: number }>;
  ordersByStatus: Array<{ status: string; count: number }>;
  topProducts: Array<{ name: string; quantity: number; amount: number }>;
  coupons: Array<{ code: string; uses: number; discount: number }>;
  bookings: {
    total: number;
    noShowRate: number;
    byProvider: Array<{ name: string; count: number }>;
    byService: Array<{ name: string; count: number }>;
  };
  returns: { delivered: number; returned: number; rate: number };
}

export const analyticsApi = {
  get: (params: { from: string; to: string; group: Grouping }) =>
    request<Analytics>(`/api/admin/analytics${buildQuery(params)}`),
};
