import {
    createUserExpectedIncome,
    getUserExpectedIncomes,
    getExpectedIncomeSummary,
    getUserExpectedIncome,
    editUserExpectedIncome,
    cancelUserExpectedIncome
} from './expected-incomes.service.js';

import {
    successResponse,
    errorResponse
} from '../../utils/response.js';

function handler(operation, message, statusCode = 200) {

    return async (req, res) => {

        try {
            const data = await operation(req);

            return successResponse(
                res, message, data, statusCode
            );

        } catch (error) {

            if ([400,404,409].includes(error.statusCode)) {
                return errorResponse(
                    res, error.message, error.statusCode
                );
            }

            console.error('Expected income error:', error.message);

            return errorResponse(
                res, 'Failed to process expected income', 500
            );
        }
    };
}

export const createExpectedIncome = handler(
    req => createUserExpectedIncome(req.user.id, req.body),
    'Expected income recorded successfully',
    201
);

export const listExpectedIncomes = handler(
    req => getUserExpectedIncomes(req.user.id, req.query),
    'Expected incomes retrieved successfully'
);

export const expectedIncomeSummary = handler(
    req => getExpectedIncomeSummary(req.user.id, req.query),
    'Expected income summary retrieved successfully'
);

export const expectedIncomeDetails = handler(
    req => getUserExpectedIncome(req.user.id, req.params.id),
    'Expected income retrieved successfully'
);

export const editExpectedIncome = handler(
    req => editUserExpectedIncome(
        req.user.id, req.params.id, req.body
    ),
    'Expected income updated successfully'
);

export const cancelIncome = handler(
    req => cancelUserExpectedIncome(req.user.id, req.params.id),
    'Expected income cancelled successfully'
);
