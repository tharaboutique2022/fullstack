import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getRouteParam } from '../../utils/routeParams';
import { getValidatedBody, getValidatedQuery } from '../../utils/validatedRequest';
import * as reviewService from './review.service';
import type { ListAdminReviewsQuery } from './review.validation';

export const createProductReview = asyncHandler(async (req: Request, res: Response) => {
  const review = await reviewService.createProductReview(req.user!.id, getValidatedBody(req));
  sendSuccess(res, review, 'Review submitted', 201);
});

export const createServiceReview = asyncHandler(async (req: Request, res: Response) => {
  const review = await reviewService.createServiceReview(req.user!.id, getValidatedBody(req));
  sendSuccess(res, review, 'Review submitted', 201);
});

export const listProductReviews = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await reviewService.listProductReviews(getRouteParam(req.params.productId)));
});

export const listProviderReviews = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await reviewService.listProviderReviews(getRouteParam(req.params.providerId)));
});

export const listMyReviews = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await reviewService.listMyReviews(req.user!.id));
});

export const updateReview = asyncHandler(async (req: Request, res: Response) => {
  const review = await reviewService.updateReview(req.user!.id, getRouteParam(req.params.id), getValidatedBody(req));
  sendSuccess(res, review, 'Review updated');
});

export const deleteReview = asyncHandler(async (req: Request, res: Response) => {
  await reviewService.deleteReview(req.user!.id, getRouteParam(req.params.id));
  sendSuccess(res, null, 'Review deleted');
});

export const reportReview = asyncHandler(async (req: Request, res: Response) => {
  const body = getValidatedBody<{ reason?: string }>(req);
  await reviewService.reportReview(req.user!.id, getRouteParam(req.params.id), body.reason);
  sendSuccess(res, null, 'Review reported', 201);
});

export const listAdminReviews = asyncHandler(async (req: Request, res: Response) => {
  const q = getValidatedQuery<ListAdminReviewsQuery>(req);
  sendSuccess(res, await reviewService.listAdminReviews(q.filter, q.page, q.pageSize, q.search), 'Reviews fetched');
});

export const hideReview = asyncHandler(async (req: Request, res: Response) => {
  await reviewService.hideReview(getRouteParam(req.params.id));
  sendSuccess(res, null, 'Review hidden');
});

export const restoreReview = asyncHandler(async (req: Request, res: Response) => {
  await reviewService.restoreReview(getRouteParam(req.params.id));
  sendSuccess(res, null, 'Review restored');
});
