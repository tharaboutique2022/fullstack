import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateReturnInput } from '@ecomm/shared';
import { returnsApi } from '@/api/returns';

export const returnKeys = {
  list: ['returns'] as const,
  eligibility: (orderId: string) => ['returns', 'eligibility', orderId] as const,
};

export function useMyReturns(enabled = true) {
  return useQuery({ queryKey: returnKeys.list, queryFn: returnsApi.list, enabled });
}

export function useReturnEligibility(orderId: string, enabled = true) {
  return useQuery({ queryKey: returnKeys.eligibility(orderId), queryFn: () => returnsApi.eligibility(orderId), enabled: enabled && !!orderId });
}

export function useCreateReturn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateReturnInput) => returnsApi.create(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: returnKeys.list });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}
