import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware.js';

import {
    createExpectedIncome,
    listExpectedIncomes,
    expectedIncomeSummary,
    expectedIncomeDetails,
    editExpectedIncome,
    cancelIncome
} from './expected-incomes.controller.js';

const router = Router();

router.use(authenticate);

router.post('/', createExpectedIncome);
router.get('/', listExpectedIncomes);
router.get('/summary', expectedIncomeSummary);
router.get('/:id', expectedIncomeDetails);
router.patch('/:id', editExpectedIncome);
router.patch('/:id/cancel', cancelIncome);

export default router;
