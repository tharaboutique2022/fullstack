import { request } from '@/lib/apiClient';

export interface DeletionStatus {
  canDelete: boolean;
  blockers: string[];
}

export const accountApi = {
  deletionStatus: () => request<DeletionStatus>('/api/users/me/deletion-status'),
  deleteAccount: (proof: { password?: string; accessToken?: string }) =>
    request<{ deleted: true }>('/api/users/me/delete', { method: 'POST', body: JSON.stringify(proof) }),
};
