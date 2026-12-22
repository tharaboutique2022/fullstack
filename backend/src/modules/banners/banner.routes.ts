import { Router } from 'express';
import { z } from 'zod';
import { BANNER_LINK_TYPES } from '@ecomm/shared';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { validate } from '../../middleware/errorHandler';
import { managers } from '../../middleware/roles';
import { getValidatedBody } from '../../utils/validatedRequest';
import { getRouteParam } from '../../utils/routeParams';
import * as banners from './banner.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').nullish();
const bannerSchema = z.object({
  title: z.string().trim().min(1).max(100),
  imageUrl: z.string().trim().max(500).url().regex(/^https?:\/\//, 'must be a web address'),
  linkType: z.enum(BANNER_LINK_TYPES),
  linkValue: z.string().trim().max(100).nullish(),
  startDate: date,
  endDate: date,
  isActive: z.boolean().default(true),
});
const orderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) });

export const publicBannerRouter = Router();
publicBannerRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await banners.listPublicBanners());
  })
);

export const adminBannerRouter = Router();
adminBannerRouter.use(managers);
adminBannerRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await banners.listAdminBanners());
  })
);
adminBannerRouter.post(
  '/',
  validate(bannerSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await banners.createBanner(getValidatedBody(req)), 'Banner added', 201);
  })
);
adminBannerRouter.put(
  '/order',
  validate(orderSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await banners.reorderBanners(getValidatedBody<{ ids: string[] }>(req).ids));
  })
);
adminBannerRouter.put(
  '/:id',
  validate(bannerSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await banners.updateBanner(getRouteParam(req.params.id), getValidatedBody(req)), 'Banner saved');
  })
);
adminBannerRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    sendSuccess(res, await banners.deleteBanner(getRouteParam(req.params.id)), 'Banner removed');
  })
);
