import type { Coupon, PaginatedResult } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export interface CreateCouponInput {
  code: string;
  description?: string | null;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrderAmount?: number;
  maxUses?: number | null;
  perUserLimit?: number;
  isActive?: boolean;
}

export const couponsApi = {
  list: (params: { page: number; search?: string }) => {
    const query = new URLSearchParams({ page: String(params.page), limit: '20' });
    if (params.search) query.set('search', params.search);
    return request<PaginatedResult<Coupon>>('/api/admin/coupons?' + query.toString());
  },
  create: (body: CreateCouponInput) =>
    request<Coupon>('/api/admin/coupons', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
