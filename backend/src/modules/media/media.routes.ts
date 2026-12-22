import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AppError } from '../../errors/AppError';
import { authenticate } from '../../middleware/auth';
import { managers } from '../../middleware/roles';
import { adminMediaLimiter, customerMediaLimiter } from '../../middleware/rateLimit';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { ADMIN_MAX_BYTES, CUSTOMER_MAX_BYTES, CUSTOMER_PURPOSES, serializeMedia, uploadImage } from './media.service';

const purposeSchema = z.enum(['product', 'category', 'variant', 'provider', 'package', 'review', 'return', 'banner']);

/** Memory storage with a hard size cap; a single file in the "file" field. Multer's errors become clean 4xx answers. */
function uploader(maxBytes: number): RequestHandler {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: 1, fields: 5, parts: 8 } }).single('file');
  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (error: unknown) => {
      if (!error) return next();
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(`Image is too large (maximum ${Math.round(maxBytes / (1024 * 1024))} MB)`, 413, 'BAD_REQUEST'));
        }
        return next(AppError.badRequest('Invalid upload. Send one image in the "file" field.'));
      }
      next(error);
    });
  };
}

function handle(allowed: readonly string[] | null) {
  return asyncHandler(async (req, res) => {
    if (!req.file) throw AppError.badRequest('No image received. Send it in the "file" field.');
    const parsed = purposeSchema.safeParse(req.body?.purpose);
    if (!parsed.success) throw AppError.validation({ purpose: ['Invalid purpose'] });
    if (allowed && !allowed.includes(parsed.data)) throw AppError.forbidden('This kind of image cannot be uploaded here');
    const asset = await uploadImage({ userId: req.user!.id, file: req.file.buffer, purpose: parsed.data });
    sendSuccess(res, serializeMedia(asset), 'Image uploaded', 201);
  });
}

/** POST /api/media: any signed-in user, review and return photos only (3 MB, 20 per hour). */
export const customerMediaRouter = Router();
customerMediaRouter.post(
  '/',
  authenticate,
  customerMediaLimiter,
  uploader(CUSTOMER_MAX_BYTES),
  handle(CUSTOMER_PURPOSES)
);

/** POST /api/admin/media: mounted behind authenticate + authorize('admin') in app.ts (5 MB). */
export const adminMediaRouter = Router();
adminMediaRouter.post('/', managers, adminMediaLimiter, uploader(ADMIN_MAX_BYTES), handle(null));
