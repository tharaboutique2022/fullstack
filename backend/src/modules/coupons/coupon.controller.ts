import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getRouteParam } from '../../utils/routeParams';
import { getValidatedBody, getValidatedQuery } from '../../utils/validatedRequest';
import * as couponService from './coupon.service';
import type { ListCouponsQuery, ValidateCouponInput } from './coupon.validation';

export const validateCoupon = asyncHandler(async (req: Request, res: Response) => {
  const input = getValidatedBody<ValidateCouponInput>(req);
  const result = await couponService.validateCouponCode(input.code, input.subtotal, req.user?.id);
  sendSuccess(res, result, 'Coupon applied');
});

export const listCoupons = asyncHandler(async (req: Request, res: Response) => {
  const result = await couponService.listCoupons(getValidatedQuery<ListCouponsQuery>(req));
  sendSuccess(res, result);
});

export const createCoupon = asyncHandler(async (req: Request, res: Response) => {
  const coupon = await couponService.createCoupon(getValidatedBody(req));
  sendSuccess(res, coupon, 'Coupon created', 201);
});

export const updateCoupon = asyncHandler(async (req: Request, res: Response) => {
  const coupon = await couponService.updateCoupon(getRouteParam(req.params.id), getValidatedBody(req));
  sendSuccess(res, coupon, 'Coupon updated');
});
