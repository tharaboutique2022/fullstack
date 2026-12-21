import type { StaffRole } from '@ecomm/shared';
import type { PaginatedResult } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';
import { buildQuery } from '@/lib/query';

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  deactivatedAt: string | null;
  createdAt: string;
}

export interface AuditRow {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entity: string;
  entityId: string | null;
  summary: unknown;
  moneyAction: boolean;
  ip: string | null;
  createdAt: string;
}

export const staffApi = {
  list: (page: number, search: string) =>
    request<PaginatedResult<StaffMember>>(`/api/admin/staff${buildQuery({ page, search })}`),
  create: (body: { name: string; email: string; password: string; role: StaffRole }) =>
    request<StaffMember>('/api/admin/staff', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, body: { role?: StaffRole; active?: boolean }) =>
    request<StaffMember>(`/api/admin/staff/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  resetPassword: (id: string, password: string) =>
    request<{ id: string }>(`/api/admin/staff/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ password }) }),
  auditLog: (page: number, search: string) =>
    request<PaginatedResult<AuditRow>>(`/api/admin/audit-log${buildQuery({ page, search })}`),
};
