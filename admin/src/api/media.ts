import type { MediaAsset, MediaPurpose } from '@ecomm/shared/api.types';
import { request } from '@/lib/apiClient';

export const mediaApi = {
  /** Uploads one image (the server checks the real file type, resizes it and strips location data). */
  upload: (file: File, purpose: MediaPurpose) => {
    const form = new FormData();
    form.append('purpose', purpose);
    form.append('file', file);
    return request<MediaAsset>('/api/admin/media', { method: 'POST', body: form });
  },
};
