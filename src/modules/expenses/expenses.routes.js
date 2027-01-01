import { previewExpense } from './expenses.controller.js';
import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware.js';

import {
    listExpenseCategories,
    createExpense,
    listExpenses,
    expenseDetails,
    reverseExpenseController
} from './expenses.controller.js';

const router = Router();

router.use(authenticate);

router.get('/categories', listExpenseCategories);
router.post('/preview', previewExpense);

router.post('/', createExpense);
router.get('/', listExpenses);
router.get('/:id', expenseDetails);
router.post('/:id/reverse', reverseExpenseController);

export default router;
