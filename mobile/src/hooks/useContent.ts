import { useQuery } from '@tanstack/react-query';
import { contentApi } from '@/api/content';

const TEN_MINUTES = 10 * 60_000;

/** Home banners, cached so the screen shows them at once when you come back. */
export function useBanners() {
  return useQuery({ queryKey: ['banners'], queryFn: contentApi.banners, staleTime: TEN_MINUTES, gcTime: 6 * TEN_MINUTES });
}

/** Support contact, FAQ and fee info. Kept in memory for 10 minutes so screens open instantly. */
export function usePublicSettings() {
  return useQuery({ queryKey: ['settings', 'public'], queryFn: contentApi.settings, staleTime: TEN_MINUTES });
}

export function useContentPage(slug: string) {
  return useQuery({ queryKey: ['content', slug], queryFn: () => contentApi.page(slug), staleTime: TEN_MINUTES });
}
