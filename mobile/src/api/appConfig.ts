import type { AppConfig } from '@ecomm/shared';
import { request } from '@/lib/apiClient';

export const appConfigApi = {
  get: () => request<AppConfig>('/api/app-config'),
};
