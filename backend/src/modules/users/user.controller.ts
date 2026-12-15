import type { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import * as userService from './user.service';

export const listCustomers = asyncHandler(async (req: Request, res: Response) => {
  // Clamp: a negative page would make Prisma throw (500), and an unbounded limit would dump the table.
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 20));
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const result = await userService.listCustomers({ page, limit, search });
  sendSuccess(res, result);
});
