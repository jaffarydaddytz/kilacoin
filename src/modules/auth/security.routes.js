import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate } from '../../middleware/auth.middleware.js';

import {
    forgotPassword,
    resetPassword,
    requestVerification,
    verifyEmail,
    changePassword,
    logoutAll
} from './security.controller.js';

const router = Router();

function limiter(limit) {
    return rateLimit({
        windowMs: 15 * 60 * 1000,
        limit,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (req, res) => res.status(429).json({
            status: 'error',
            message: 'Too many requests. Try again later.',
            request_id: req.requestId
        })
    });
}

router.post('/forgot-password', limiter(5), forgotPassword);

router.post('/reset-password', limiter(10), resetPassword);

router.post('/verify-email', limiter(10), verifyEmail);

router.post(
    '/request-verification',
    authenticate,
    limiter(5),
    requestVerification
);

router.patch(
    '/change-password',
    authenticate,
    limiter(10),
    changePassword
);

router.post(
    '/logout-all',
    authenticate,
    limiter(10),
    logoutAll
);

export default router;
