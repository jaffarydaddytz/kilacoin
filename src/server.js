import 'dotenv/config';
import { mountDocumentation } from './config/swagger.js';

import { requestId } from './middleware/request-id.middleware.js';
import {
    notFound,
    globalErrorHandler
} from './middleware/error.middleware.js';
import financeRoutes from './modules/finance/finance.routes.js';
import expectedIncomeRoutes from './modules/expected-incomes/expected-incomes.routes.js';
import incomeSourceRoutes from './modules/income-sources/income-sources.routes.js';
import transferRoutes from './modules/transfers/transfers.routes.js';
import expenseRoutes from './modules/expenses/expenses.routes.js';
import binderRoutes from './modules/binders/binders.routes.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pool } from './config/database.js';
import { successResponse, errorResponse } from './utils/response.js';

import authRoutes from './modules/auth/auth.routes.js';
import accountRoutes from './modules/accounts/accounts.routes.js';

// Initialize Express
import paydayRoutes from './modules/paydays/paydays.routes.js';

const app = express();
app.set("trust proxy", 1);

app.use(requestId);
const PORT = process.env.PORT || 3000;

// Log incoming requests and outgoing responses
app.use((req, res, next) => {

    // Record request start time
    const start = Date.now();

    // Log incoming request
    console.log(`[REQUEST] ${req.method} ${req.path}`);

    // Log completed response
    res.on('finish', () => {

        const duration = Date.now() - start;

        console.log(
            `[RESPONSE] ${req.method} ${req.path} ${res.statusCode} ${duration}ms`
        );
    });

    next();
});

// Security middleware
app.disable('x-powered-by');
app.use(helmet());

// CORS configuration
app.use(cors({
    origin: process.env.FRONTEND_URL,
    credentials: true
}));

app.use(cookieParser());

// Request body parsing
app.use(express.json({ limit: '100kb' }));


//Mount Router
app.use('/api/v1/auth', authRoutes);
//Mount financial account routes
app.use('/api/v1/accounts', accountRoutes);

// Mount Payday routes
app.use('/api/v1/expenses', expenseRoutes);
app.use('/api/v1/transfers', transferRoutes);
app.use('/api/v1/income-sources', incomeSourceRoutes);
app.use('/api/v1', financeRoutes);
app.use('/api/v1/expected-incomes', expectedIncomeRoutes);
app.use('/api/v1', binderRoutes);
app.use('/api/v1/paydays', paydayRoutes);

// Health endpoint
app.get('/health', (req, res) => {
    return successResponse(res, 'KilaCoin API is running');
});

// Database readiness endpoint
app.get('/ready', async (req, res) => {
    try {
        await pool.query('SELECT 1');

        return successResponse(res, 'KilaCoin API is ready');
    } catch (error) {
        return errorResponse(res, 'Database unavailable', 503);
    }
});


//start server for incoming requests and outgoing response
// Return JSON for unknown endpoints
mountDocumentation(app);

app.use(notFound);

// Handle unexpected errors
app.use(globalErrorHandler);

app.listen(PORT, () => {
    console.log(`KilaCoin API is running on port ${PORT}`);
});
