import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pool } from './config/database.js';
import { successResponse, errorResponse } from './utils/response.js';

// Initialize Express
const app = express();
const PORT = process.env.PORT || 3000;

// Security middleware
app.disable('x-powered-by');
app.use(helmet());

// CORS configuration
app.use(cors({
    origin: process.env.FRONTEND_URL
}));

// Request body parsing
app.use(express.json({ limit: '100kb' }));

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

app.listen(PORT, () => {
    console.log(`KilaCoin API is running on port ${PORT}`);
});