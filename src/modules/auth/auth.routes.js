import securityRoutes from './security.routes.js';
import {
    loginLimiter,
    registrationLimiter
} from '../../middleware/rate-limit.middleware.js';

import { Router } from 'express';
import { register, login, getAuthenticatedUser, logout } from './auth.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';


const router = Router();

//PUBLIC ROUTES
//user registration
router.post('/register', registrationLimiter, register);
//user login
router.post('/login', loginLimiter, login);

//PROTECTED ROUTES
//get user own details
router.get('/me', authenticate, getAuthenticatedUser);
// Logout the authenticated user
router.post('/logout', authenticate, logout);


router.use(securityRoutes);

export default router;
