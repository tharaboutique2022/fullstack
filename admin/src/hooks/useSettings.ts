import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { settingsApi } from '@/api/settings';

export function useAdminSettings() {
  return useQuery({ queryKey: ['adminSettings'], queryFn: settingsApi.get });
}

export function useSaveSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => settingsApi.save(body),
    onSuccess: (data) => queryClient.setQueryData(['adminSettings'], data),
  });
}

export function useAdminPages() {
  return useQuery({ queryKey: ['adminPages'], queryFn: settingsApi.pages });
}

export function useSavePage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, title, body }: { slug: string; title: string; body: string }) => settingsApi.savePage(slug, { title, body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['adminPages'] }),
  });
}
