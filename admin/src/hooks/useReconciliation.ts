import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { reconciliationApi } from '@/api/reconciliation';

const keys = {
  issues: (status: 'open' | 'resolved') => ['paymentIssues', status] as const,
  latest: ['paymentIssues', 'latest'] as const,
};

export function usePaymentIssues(status: 'open' | 'resolved') {
  return useQuery({ queryKey: keys.issues(status), queryFn: () => reconciliationApi.issues(status) });
}

export function useLatestReconciliation() {
  return useQuery({ queryKey: keys.latest, queryFn: reconciliationApi.latest });
}

export function useRunReconciliation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: reconciliationApi.run,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['paymentIssues'] }),
  });
}
