import * as service from './security.service.js';

import {
    successResponse,
    errorResponse
} from '../../utils/response.js';

function handle(action) {

    return async (req, res) => {

        try {
            res.set('Cache-Control', 'no-store');

            return await action(req, res);

        } catch (error) {

            if ([400, 401, 403, 409, 503].includes(error.statusCode)) {
                return errorResponse(
                    res,
                    error.message,
                    error.statusCode
                );
            }

            console.error('Account security operation failed');

            return errorResponse(
                res,
                'Unable to complete account security operation',
                500
            );
        }
    };
}

export const forgotPassword = handle(async (req, res) => {

    const pending = service.requestReset(req.body?.email);

    // Allow a serverless runtime to retain pending work when configured.
    if (typeof req.app.locals.waitUntil === 'function') {
        req.app.locals.waitUntil(pending.catch(() => {}));
    }

    return successResponse(
        res,
        'If the account exists, a reset code will be sent',
        null,
        202
    );
});

export const resetPassword = handle(async (req, res) => {

    await service.resetPassword(
        req.body?.token,
        req.body?.new_password
    );

    return successResponse(
        res,
        'Password reset successfully. Please log in again.'
    );
});

export const requestVerification = handle(async (req, res) => {

    await service.requestVerification(req.user.id);

    return successResponse(
        res,
        'Verification request processed',
        null,
        202
    );
});

export const verifyEmail = handle(async (req, res) => {

    await service.verifyEmail(req.body?.token);

    return successResponse(res, 'Email verified successfully');
});

export const changePassword = handle(async (req, res) => {

    await service.changePassword(
        req.user.id,
        req.user.session_id,
        req.body?.current_password,
        req.body?.new_password
    );

    return successResponse(
        res,
        'Password changed successfully. Please log in again.'
    );
});

export const logoutAll = handle(async (req, res) => {

    const count = await service.logoutAll(
        req.user.id,
        req.user.session_id
    );

    return successResponse(
        res,
        'All sessions revoked successfully',
        { revoked_sessions: count }
    );
});
