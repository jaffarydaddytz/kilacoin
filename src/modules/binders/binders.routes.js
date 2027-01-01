import {
    ensureBinders,
    addManyEnvelopes
} from './binders.controller.js';

import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware.js';

import {
    addBinder,
    listBinders,
    binderDetails,
    addEnvelope,
    listEnvelopes,
    allocateEnvelope,
    releaseEnvelope,
    envelopeHistory
} from './binders.controller.js';

const router = Router();

router.post('/money-binders', authenticate, addBinder);
router.get('/money-binders', authenticate, listBinders);
router.get('/money-binders/:id', authenticate, binderDetails);

router.post('/money-binders/:id/envelopes', authenticate, addEnvelope);
router.get('/money-binders/:id/envelopes', authenticate, listEnvelopes);

router.post('/envelopes/:id/allocate', authenticate, allocateEnvelope);
router.post('/envelopes/:id/release', authenticate, releaseEnvelope);
router.get('/envelopes/:id/history', authenticate, envelopeHistory);

// Automatic cash account initialization
router.post(
    '/money-binders/ensure',
    authenticate,
    ensureBinders
);

// Bulk envelope creation
router.post(
    '/money-binders/:id/envelopes/bulk',
    authenticate,
    addManyEnvelopes
);

export default router;
