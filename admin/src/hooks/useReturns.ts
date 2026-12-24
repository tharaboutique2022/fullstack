import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReturnReasonType, ReturnStatus } from '@ecomm/shared';
import { returnsApi } from '@/api/returns';

export function useReturns(status?: ReturnStatus, page = 1, search?: string) {
  return useQuery({
    queryKey: ['returns', status ?? 'all', page, search ?? ''],
    queryFn: () => returnsApi.list(status, page, search),
    placeholderData: keepPreviousData,
  });
}

export function useReturnAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action:
      | { type: 'approve'; id: string; note?: string; reasonType?: ReturnReasonType }
      | { type: 'reject'; id: string; note: string }
      | { type: 'receive'; id: string; restock: boolean; note?: string }
      | { type: 'refund'; id: string; includeShipping?: boolean }
      | { type: 'close'; id: string; note: string }) => {
      switch (action.type) {
        case 'approve':
          return returnsApi.approve(action.id, { note: action.note, reasonType: action.reasonType });
        case 'reject':
          return returnsApi.reject(action.id, action.note);
        case 'receive':
          return returnsApi.receive(action.id, { restock: action.restock, note: action.note });
        case 'refund':
          return returnsApi.refund(action.id, { includeShipping: action.includeShipping });
        case 'close':
          return returnsApi.close(action.id, action.note);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['returns'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}
