
import {
    getIncomeCategories,
    recordPayday,
    getPaydays,
    getPaydayById
} from './paydays.service.js';

import {
    successResponse,
    errorResponse
} from '../../utils/response.js';

// Handle Payday errors
function handleError(res, error) {

    if ([400, 404, 409].includes(error.statusCode)) {
        return errorResponse(res, error.message, error.statusCode);
    }

    console.error('Payday error:', error.message);

    return errorResponse(
        res,
        'Unable to process Payday request',
        500
    );
}

// Retrieve income categories
export const listIncomeCategories = async (req, res) => {

    try {

        const categories = await getIncomeCategories(req.user.id);

        return successResponse(
            res,
            'Income categories retrieved successfully',
            categories
        );

    } catch (error) {
        return handleError(res, error);
    }
};

// Record money received
export const createUserPayday = async (req, res) => {

    try {

        const payday = await recordPayday(
            req.user.id,
            req.body,
            req.get('Idempotency-Key')
        );

        return successResponse(
            res,
            'Payday recorded successfully',
            payday,
            201
        );

    } catch (error) {
        return handleError(res, error);
    }
};

// Retrieve user Paydays
export const listPaydays = async (req, res) => {

    try {

        const paydays = await getPaydays(req.user.id);

        return successResponse(
            res,
            'Paydays retrieved successfully',
            paydays
        );

    } catch (error) {
        return handleError(res, error);
    }
};

// Retrieve individual Payday
export const getPaydayDetails = async (req, res) => {

    try {

        const payday = await getPaydayById(
            req.user.id,
            req.params.id
        );

        return successResponse(
            res,
            'Payday retrieved successfully',
            payday
        );

    } catch (error) {
        return handleError(res, error);
    }
};
