import allocationRoutes from './allocations.routes.js';

import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware.js';

import {
    listIncomeCategories,
    createUserPayday,
    listPaydays,
    getPaydayDetails
} from './paydays.controller.js';

const router = Router();

// Protect all Payday endpoints
router.use(authenticate);

// Retrieve income categories
router.use(allocationRoutes);

router.get('/categories', listIncomeCategories);

// Record Payday
router.post('/', createUserPayday);

// Retrieve Paydays
router.get('/', listPaydays);

// Retrieve an individual Payday
router.get('/:id', getPaydayDetails);

export default router;
