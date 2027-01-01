import { previewTransfer } from './transfers.controller.js';
import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware.js';

import {
    createTransfer,
    listTransfers,
    transferDetails,
    reverseTransferController
} from './transfers.controller.js';

const router = Router();

router.use(authenticate);

router.post('/preview', previewTransfer);
router.post('/', createTransfer);
router.get('/', listTransfers);
router.get('/:id', transferDetails);
router.post('/:id/reverse', reverseTransferController);

export default router;
