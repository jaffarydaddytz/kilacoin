import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware.js';

import {
    createIncomeSource,
    listIncomeSources,
    incomeSourceDetails,
    editIncomeSource,
    archiveIncomeSource,
    restoreIncomeSource
} from './income-sources.controller.js';

const router = Router();

router.use(authenticate);

router.post('/', createIncomeSource);
router.get('/', listIncomeSources);
router.get('/:id', incomeSourceDetails);
router.patch('/:id', editIncomeSource);
router.patch('/:id/archive', archiveIncomeSource);
router.patch('/:id/restore', restoreIncomeSource);

export default router;
