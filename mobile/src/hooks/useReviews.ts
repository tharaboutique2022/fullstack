import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateProductReviewInput,
  CreateServiceReviewInput,
  Review,
  UpdateReviewInput,
} from '@ecomm/shared/api.types';
import { reviewsApi } from '@/api/reviews';
import { reviewKeys } from '@/lib/queryKeys';

export { reviewKeys };

export function useProductReviews(productId: string, enabled = true) {
  return useQuery({
    queryKey: reviewKeys.product(productId),
    queryFn: () => reviewsApi.listProductReviews(productId),
    enabled: enabled && !!productId,
  });
}

export function useMyReviews(enabled = true) {
  return useQuery({ queryKey: reviewKeys.mine, queryFn: reviewsApi.listMine, enabled });
}

/** Ratings live on products and providers, so every review change refreshes those lists too. */
function useRefreshAfterChange() {
  const queryClient = useQueryClient();
  return (review?: Pick<Review, 'productId'>) => {
    queryClient.invalidateQueries({ queryKey: reviewKeys.mine });
    queryClient.invalidateQueries({ queryKey: ['reviews'] });
    queryClient.invalidateQueries({ queryKey: ['categoryProducts'] });
    queryClient.invalidateQueries({ queryKey: ['product'] });
    queryClient.invalidateQueries({ queryKey: ['serviceProviders'] });
    queryClient.invalidateQueries({ queryKey: ['serviceProvider'] });
    if (review?.productId) queryClient.invalidateQueries({ queryKey: reviewKeys.product(review.productId) });
  };
}

export function useCreateProductReview() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (input: CreateProductReviewInput) => reviewsApi.createProductReview(input),
    onSuccess: refresh,
  });
}

export function useCreateServiceReview() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (input: CreateServiceReviewInput) => reviewsApi.createServiceReview(input),
    onSuccess: refresh,
  });
}

export function useUpdateReview() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateReviewInput & { id: string }) => reviewsApi.update(id, input),
    onSuccess: refresh,
  });
}

export function useDeleteReview() {
  const refresh = useRefreshAfterChange();
  return useMutation({ mutationFn: (id: string) => reviewsApi.remove(id), onSuccess: () => refresh() });
}

export function useReportReview() {
  return useMutation({ mutationFn: (id: string) => reviewsApi.report(id) });
}
