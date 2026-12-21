import type { PaginatedResult } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';
import { buildQuery } from '@/lib/query';

export type StockFilter = 'all' | 'low' | 'out';
export type AdjustReason = 'received' | 'damaged' | 'correction' | 'other';

export interface InventoryRow {
  productId: string;
  variantId: string | null;
  name: string;
  variant: string | null;
  quantity: number;
  threshold: number;
}

export interface StockChange {
  id: string;
  change: number;
  quantityAfter: number;
  reason: string;
  note: string | null;
  createdAt: string;
}

export const inventoryApi = {
  list: (params: { filter: StockFilter; search: string; page: number }) =>
    request<PaginatedResult<InventoryRow>>(`/api/admin/inventory${buildQuery(params)}`),
  adjust: (body: { productId: string; variantId: string | null; change: number; reason: AdjustReason; note?: string }) =>
    request<{ quantity: number }>('/api/admin/inventory/adjust', { method: 'POST', body: JSON.stringify(body) }),
  history: (productId: string, variantId: string | null, page: number) =>
    request<PaginatedResult<StockChange>>(
      `/api/admin/inventory/${productId}/history${buildQuery({ variantId: variantId ?? undefined, page })}`
    ),
};
