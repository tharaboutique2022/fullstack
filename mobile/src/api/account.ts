import type { OtpRequestResponse } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export interface DeletionStatus {
  canDelete: boolean;
  blockers: string[];
}

export const accountApi = {
  deletionStatus: () => request<DeletionStatus>('/api/users/me/deletion-status'),
  requestCode: () => request<OtpRequestResponse>('/api/users/me/deletion-code', { method: 'POST' }),
  deleteAccount: (proof: { password?: string; code?: string }) =>
    request<{ deleted: true }>('/api/users/me/delete', { method: 'POST', body: JSON.stringify(proof) }),
};
