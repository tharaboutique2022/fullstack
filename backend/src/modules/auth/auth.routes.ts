import { Router } from 'express';
import { authLimiter, failedLoginLimiter, otpRequestLimiter, otpVerifyLimiter, userActionLimiter } from '../../middleware/rateLimit';
import * as authController from './auth.controller';
import { registerSchema, loginSchema, updateProfileSchema, forgotPasswordSchema, resetPasswordSchema, changePasswordSchema, refreshSchema, otpRequestSchema, otpVerifySchema, linkPhoneVerifySchema, widgetLoginSchema, widgetLinkSchema } from './auth.validation';
import { validate } from '../../middleware/errorHandler';
import { authenticate } from '../../middleware/auth';

const router = Router();

router.post('/register', authLimiter, validate(registerSchema), authController.register);
router.post('/login', authLimiter, failedLoginLimiter, validate(loginSchema), authController.login);
router.post('/refresh', authLimiter, validate(refreshSchema), authController.refresh);
router.post('/logout', authLimiter, validate(refreshSchema), authController.logout);
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), authController.resetPassword);
router.post('/otp/request', otpRequestLimiter, validate(otpRequestSchema), authController.requestOtp);
router.post('/otp/verify', otpVerifyLimiter, validate(otpVerifySchema), authController.verifyOtp);
router.post('/otp/widget', otpVerifyLimiter, validate(widgetLoginSchema), authController.widgetLogin);
router.post('/me/phone/widget', authenticate, userActionLimiter, validate(widgetLinkSchema), authController.widgetLinkPhone);
router.post('/me/phone/request', authenticate, userActionLimiter, validate(otpRequestSchema), authController.requestPhoneLinkOtp);
router.post('/me/phone/verify', authenticate, userActionLimiter, validate(linkPhoneVerifySchema), authController.verifyPhoneLinkOtp);
router.patch('/me/password', authenticate, validate(changePasswordSchema), authController.changePassword);
router.get('/me', authenticate, authController.me);
router.patch('/me', authenticate, validate(updateProfileSchema), authController.updateProfile);

export default router;
