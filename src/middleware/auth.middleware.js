import jwt from 'jsonwebtoken';
import { findSession } from '../modules/auth/auth.repository.js';
import { errorResponse } from '../utils/response.js';

// Authenticate incoming requests
export const authenticate = async (req, res, next) => {

    // Retrieve the authorization header
    const authorization = req.headers.authorization;

    // Verify that a Bearer token was supplied
    if (!authorization || !authorization.startsWith('Bearer ')) {
        return errorResponse(res, 'Authentication required', 401);
    }

    // Extract the JWT
    const token = authorization.slice(7).trim();

    let decoded;

    try {

        // Verify token signature and expiration
        decoded = jwt.verify(token, process.env.JWT_SECRET, {
            algorithms: ['HS256']
        });

    } catch (error) {

        // Reject invalid or expired tokens
        return errorResponse(res, 'Invalid or expired token', 401);
    }

    try {

        // Retrieve the authentication session
        const session = await findSession(decoded.jti, decoded.sub);

        // Verify that the session exists
        if (!session) {
            return errorResponse(res, 'Invalid session', 401);
        }

        // Check whether the session has been revoked
        if (session.revoked_at) {
            return errorResponse(res, 'Session revoked', 401);
        }

        // Check whether the session has expired
        if (new Date(session.expires_at).getTime() <= Date.now()) {
            return errorResponse(res, 'Session expired', 401);
        }

        // Verify account status
        if (session.user_status !== 'ACTIVE') {
            return errorResponse(res, 'Account is not active', 403);
        }

        // Attach authenticated user information to the request
        req.user = {
            id: session.user_id,
            session_id: session.id,
            token_id: session.token_id
        };

        // Continue to the next middleware or controller
        next();

    } catch (error) {

        // Handle unexpected database or server errors
        return errorResponse(res, 'Authentication failed', 500);
    }
};