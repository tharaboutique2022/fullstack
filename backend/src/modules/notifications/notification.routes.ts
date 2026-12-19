import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { validate } from '../../middleware/errorHandler';
import { pushTokenLimiter } from '../../middleware/rateLimit';
import * as notificationController from './notification.controller';
import { registerDeviceSchema, unregisterDeviceSchema, updatePreferencesSchema } from './notification.validation';

const router = Router();

router.use(authenticate);

router.get('/', notificationController.listNotifications);
router.get('/unread-count', notificationController.getUnreadCount);
router.post('/read-all', notificationController.markAllRead);
router.get('/preferences', notificationController.getPreferences);
router.put('/preferences', pushTokenLimiter, validate(updatePreferencesSchema), notificationController.updatePreferences);
router.post('/devices', pushTokenLimiter, validate(registerDeviceSchema), notificationController.registerDevice);
router.post('/devices/unregister', pushTokenLimiter, validate(unregisterDeviceSchema), notificationController.unregisterDevice);
router.post('/:id/read', notificationController.markRead);

export default router;
