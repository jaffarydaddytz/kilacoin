import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';

import {
    createDestinationController,
    listDestinationsController,
    createAllocationController,
    listAllocationsController
} from './allocations.controller.js';

const router = Router();

router.post('/destinations', authenticate, createDestinationController);
router.get('/destinations', authenticate, listDestinationsController);

router.post('/:id/allocations', authenticate, createAllocationController);
router.get('/:id/allocations', authenticate, listAllocationsController);

export default router;
