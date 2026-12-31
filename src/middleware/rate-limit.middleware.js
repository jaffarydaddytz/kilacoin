import { rateLimit } from 'express-rate-limit';

function rateLimitResponse(message) {

    return (req, res) => {

        return res.status(429).json({
            status: 'error',
            message,
            request_id: req.requestId
        });
    };
}

// Limit unsuccessful login attempts
export const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: rateLimitResponse(
        'Too many login attempts. Try again later.'
    )
});

// Limit registration requests
export const registrationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitResponse(
        'Too many registration requests. Try again later.'
    )
});
