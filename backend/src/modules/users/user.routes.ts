import { Router } from 'express';
import { managers } from '../../middleware/roles';
import * as userController from './user.controller';

const router = Router();

router.get('/', managers, userController.listCustomers);

export default router;
