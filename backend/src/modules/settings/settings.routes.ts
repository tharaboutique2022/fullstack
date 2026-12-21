import { Router } from 'express';
import { managers, ownerOnly } from '../../middleware/roles';
import { validate } from '../../middleware/errorHandler';
import * as controller from './settings.controller';
import { savePageSchema, updateSettingsSchema } from './settings.validation';

/** Public: mounted at /api/settings. */
export const settingsRouter = Router();
settingsRouter.get('/public', controller.getPublicSettings);

/** Public: mounted at /api/content. */
export const contentRouter = Router();
contentRouter.get('/:slug', controller.getContentPage);

/** Admin: mounted at /api/admin/settings. */
export const settingsAdminRouter = Router();
settingsAdminRouter.use(ownerOnly);
settingsAdminRouter.get('/', controller.getAdminSettings);
settingsAdminRouter.put('/', validate(updateSettingsSchema), controller.updateAdminSettings);

/** Admin: mounted at /api/admin/content. */
export const contentAdminRouter = Router();
contentAdminRouter.use(managers);
contentAdminRouter.get('/', controller.listAdminPages);
contentAdminRouter.put('/:slug', validate(savePageSchema), controller.saveAdminPage);
