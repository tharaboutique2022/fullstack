import { Router } from 'express';
import { managers } from '../../middleware/roles';
import { z } from 'zod';
import * as serviceController from './service.controller';
import { paginationSchema, categorySchema } from '../catalog/catalog.validation';
import { serviceProviderSchema } from './provider.validation';
import { validate, validateQuery } from '../../middleware/errorHandler';

const listProvidersQuerySchema = paginationSchema.extend({
  categoryId: z.string().uuid().optional(),
  search: z.string().trim().min(1).optional(),
});

const availabilityQuerySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const monthQuerySchema = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) });
const blockedDateSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(200).optional().nullable(),
});

export const publicRouter = Router();
export const adminRouter = Router();

publicRouter.get(
  '/categories/services',
  validateQuery(paginationSchema),
  serviceController.listCategories
);
publicRouter.get(
  '/service-providers',
  validateQuery(listProvidersQuerySchema),
  serviceController.listProviders
);
publicRouter.get('/service-providers/:id', serviceController.getProvider);
publicRouter.get('/service-providers/:id/time-slots', serviceController.listProviderTimeSlots);
publicRouter.get('/service-providers/:id/availability', validateQuery(availabilityQuerySchema), serviceController.getAvailability);
publicRouter.get('/service-providers/:id/availability/month', validateQuery(monthQuerySchema), serviceController.getMonthAvailability);

// Backward-compatible aliases
publicRouter.get('/services', validateQuery(listProvidersQuerySchema), serviceController.listProviders);
publicRouter.get('/services/:id', serviceController.getProvider);

adminRouter.get('/service-categories', managers, serviceController.listCategories);
adminRouter.post('/service-categories', managers, validate(categorySchema), serviceController.createCategory);
adminRouter.put(
  '/service-categories/:id', managers,
  validate(categorySchema.partial()),
  serviceController.updateCategory
);
adminRouter.delete('/service-categories/:id', managers, serviceController.deleteCategory);

adminRouter.get(
  '/service-providers', managers,
  validateQuery(listProvidersQuerySchema),
  serviceController.listProviders
);
adminRouter.post('/service-providers', managers, validate(serviceProviderSchema), serviceController.createProvider);
adminRouter.put(
  '/service-providers/:id', managers,
  validate(serviceProviderSchema.partial()),
  serviceController.updateProvider
);
adminRouter.delete('/service-providers/:id', managers, serviceController.deleteProvider);
adminRouter.get('/service-providers/:id/time-slots', managers, serviceController.listProviderTimeSlots);
adminRouter.get('/service-providers/:id/blocked-dates', managers, serviceController.listBlockedDates);
adminRouter.post('/service-providers/:id/blocked-dates', managers, validate(blockedDateSchema), serviceController.addBlockedDate);
adminRouter.delete('/service-providers/:id/blocked-dates/:blockedId', managers, serviceController.removeBlockedDate);
adminRouter.get('/service-providers/:id/slot-bookings', managers, validateQuery(availabilityQuerySchema), serviceController.getSlotBookings);

// Backward-compatible aliases
adminRouter.get('/services', managers, validateQuery(listProvidersQuerySchema), serviceController.listProviders);
adminRouter.post('/services', managers, validate(serviceProviderSchema), serviceController.createProvider);
adminRouter.put('/services/:id', managers, validate(serviceProviderSchema.partial()), serviceController.updateProvider);
adminRouter.delete('/services/:id', managers, serviceController.deleteProvider);
