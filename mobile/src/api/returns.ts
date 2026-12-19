import type { CreateReturnInput, ReturnEligibility, ReturnRequest } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export const returnsApi = {
  list: () => request<ReturnRequest[]>('/api/returns'),
  eligibility: (orderId: string) => request<ReturnEligibility>(`/api/returns/eligibility/${orderId}`),
  create: (input: CreateReturnInput) => request<ReturnRequest>('/api/returns', { method: 'POST', body: JSON.stringify(input) }),
};
