import { Router } from 'express';
import { managers } from '../../middleware/roles';
import * as productController from './product.controller';
import {
  categorySchema,
  productSchema,
  listCategoriesQuerySchema,
  listCatalogQuerySchema,
} from '../catalog/catalog.validation';
import { validate, validateQuery } from '../../middleware/errorHandler';

const listProductsQuerySchema = listCatalogQuerySchema;

export const publicRouter = Router();
export const adminRouter = Router();

publicRouter.get(
  '/categories/products',
  validateQuery(listCategoriesQuerySchema),
  productController.listCategories
);
publicRouter.get('/products', validateQuery(listProductsQuerySchema), productController.listProducts);
publicRouter.get('/products/:id', productController.getProduct);

adminRouter.get(
  '/product-categories', managers,
  validateQuery(listCategoriesQuerySchema),
  productController.listCategories
);
adminRouter.post('/product-categories', managers, validate(categorySchema), productController.createCategory);
adminRouter.put(
  '/product-categories/:id', managers,
  validate(categorySchema.partial()),
  productController.updateCategory
);
adminRouter.delete('/product-categories/:id', managers, productController.deleteCategory);

adminRouter.get('/products', managers, validateQuery(listProductsQuerySchema), productController.listProducts);
adminRouter.post('/products', managers, validate(productSchema), productController.createProduct);
adminRouter.put('/products/:id', managers, validate(productSchema.partial()), productController.updateProduct);
adminRouter.delete('/products/:id', managers, productController.deleteProduct);
