import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';

import {
    listMoneyTypes,
    listAccountPurposes,
    createFinancialAccount,
    listUserAccounts,
    getAccountDetails,
    updateFinancialAccount,
    archiveFinancialAccount,
    restoreFinancialAccount,
    listAccountHistory
} from './accounts.controller.js';

const router = Router();

// Protect all financial account routes
router.use(authenticate);

// Retrieve available money types
router.get('/money-types', listMoneyTypes);

// Retrieve available account purposes
router.get('/purposes', listAccountPurposes);

// Create financial account
router.post('/', createFinancialAccount);

// Retrieve financial accounts and balances
router.get('/', listUserAccounts);

// Retrieve individual financial account
router.get('/:id', getAccountDetails);

// Update financial account
router.patch('/:id', updateFinancialAccount);

// Archive financial account
router.patch('/:id/archive', archiveFinancialAccount);

// Restore financial account
router.patch('/:id/restore', restoreFinancialAccount);

// Retrieve financial account transaction history
router.get('/:id/history', listAccountHistory);

export default router;
