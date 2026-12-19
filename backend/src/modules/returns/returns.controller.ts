import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getRouteParam } from '../../utils/routeParams';
import { getValidatedBody, getValidatedQuery } from '../../utils/validatedRequest';
import * as returnService from './returns.service';
import type {
  ApproveReturnInput,
  CloseReturnInput,
  CreateReturnInput,
  ListReturnsQuery,
  ReceiveReturnInput,
  RefundReturnInput,
  RejectReturnInput,
} from './returns.validation';

export const getEligibility = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.getReturnEligibility(req.user!.id, getRouteParam(req.params.orderId)), 'Return eligibility fetched');
});

export const createReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.createReturnRequest(req.user!.id, getValidatedBody<CreateReturnInput>(req)), 'Return requested', 201);
});

export const listMyReturns = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.listMyReturns(req.user!.id), 'Returns fetched');
});

export const getMyReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.getMyReturn(req.user!.id, getRouteParam(req.params.id)), 'Return fetched');
});

export const listAdminReturns = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.listAdminReturns(getValidatedQuery<ListReturnsQuery>(req)), 'Returns fetched');
});

export const getAdminReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.getAdminReturn(getRouteParam(req.params.id)), 'Return fetched');
});

export const approveReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.approveReturn(getRouteParam(req.params.id), getValidatedBody<ApproveReturnInput>(req), req.user!.id), 'Return approved');
});

export const rejectReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.rejectReturn(getRouteParam(req.params.id), getValidatedBody<RejectReturnInput>(req), req.user!.id), 'Return rejected');
});

export const receiveReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.receiveReturn(getRouteParam(req.params.id), getValidatedBody<ReceiveReturnInput>(req), req.user!.id), 'Return marked as received');
});

export const closeReturn = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await returnService.closeReturn(getRouteParam(req.params.id), getValidatedBody<CloseReturnInput>(req), req.user!.id), 'Return closed');
});

export const refundReturn = asyncHandler(async (req: Request, res: Response) => {
  const result = await returnService.refundReturn(getRouteParam(req.params.id), getValidatedBody<RefundReturnInput>(req), req.user!.id);
  sendSuccess(res, result, result.status === 'refunded' ? 'Refund issued' : 'Refund failed. See the error and try again.');
});
