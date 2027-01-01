import {
    trustedBrowser,
    setSessionCookie,
    clearSessionCookie
} from '../../config/session-cookie.js';

import { pool as sessionPool } from '../../config/database.js';
import { registerUser, loginUser, logoutUser } from './auth.service.js';
import { successResponse, errorResponse } from '../../utils/response.js';

export const register = async (req, res) => {

    try {
    const user = await registerUser(req.body);

    return successResponse(
        res,
        'Registration successful',
        user,
        201
    );

} catch (error) {

        // Handle validation and conflict errors
        if (error.statusCode === 400 || error.statusCode === 409) {
            return errorResponse(
                res,
                error.message,
                error.statusCode
            );
        }

        // Handle duplicate email database errors
        if (
            error.code === '23505' &&
            error.constraint === 'uq_users_email'
        ) {
            return errorResponse(res, 'Email already registered', 409);
        }

        console.error('Registration error:', error.message);
console.error('Error code:', error.code);

return errorResponse(res, 'Registration failed', 500);

        // Handle unexpected errors
        return errorResponse(res, 'Registration failed', 500);
    }
};


//Handle Login requests
export const login = async (req, res)=>{
    try {
        //authenticate the user
        const browserLogin = req.get('X-KilaCoin-Client') === 'web';

        if (browserLogin && !trustedBrowser(req)) {
            return errorResponse(
                res,
                'Untrusted browser request',
                403
            );
        }

        const result = await loginUser(req.body);

        res.set('Cache-Control', 'no-store');

        if (browserLogin) {
            setSessionCookie(
                res,
                result.token,
                result.expires_at
            );

            return successResponse(
                res,
                'Login successful',
                {
                    user: result.user,
                    expires_at: result.expires_at
                },
                200
            );
        }

        //return succesful login response
        return successResponse(res, 'login succesful', result, 200);
    } catch (error) {
           // Handle expected authentication errors
        if (
            error.statusCode === 400 ||
            error.statusCode === 401 ||
            error.statusCode === 403
        ) {
            return errorResponse(res, error.message, error.statusCode);
        }

        // Handle unexpected server errors
        return errorResponse(res, 'Login failed', 500);
        
    }
}

// Return authenticated user information

export const getAuthenticatedUser = async (req, res) => {

    res.set('Cache-Control', 'no-store');

    try {

        // Preserve the current response for Bearer clients
        if (!req.browserSession) {
            return successResponse(
                res,
                'User authenticated successfully',
                req.user,
                200
            );
        }

        const result = await sessionPool.query(
            `SELECT
                id,
                first_name,
                last_name,
                email,
                phone_number,
                status
             FROM users
             WHERE id = $1
             AND status = 'ACTIVE'`,
            [req.user.id]
        );

        if (!result.rows.length) {
            return errorResponse(
                res,
                'Invalid session',
                401
            );
        }

        return successResponse(
            res,
            'User authenticated successfully',
            {
                ...req.user,
                user: result.rows[0]
            },
            200
        );

    } catch (error) {
        console.error(
            'Session restoration failed:',
            error.message
        );

        return errorResponse(
            res,
            'Failed to restore session',
            500
        );
    }
};

export const logout = async (req, res) => {

    try {

        // Retrieve authenticated user and session identifiers
        const { id, session_id } = req.user;

        // Revoke the current session
        await logoutUser(session_id, id);

        if (req.browserSession) {
            clearSessionCookie(res);
        }

        // Return successful logout response
        return successResponse(res, 'Logout successful');

    } catch (error) {

        // Handle unexpected server errors
        return errorResponse(res, 'Logout failed', 500);
    }
};