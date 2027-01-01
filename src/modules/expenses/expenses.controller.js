import {
    getExpenseCategories,
    recordExpense,
    getExpenses,
    getExpenseDetails,
    reverseExpense
} from './expenses.service.js';

import {
    successResponse,
    errorResponse
} from '../../utils/response.js';

function handler(operation, message, status = 200) {

    return async (req, res) => {

        try {
            const result = await operation(req);

            return successResponse(res, message, result, status);

        } catch (error) {

            if ([400,404,409].includes(error.statusCode)) {
                return errorResponse(
                    res, error.message, error.statusCode
                );
            }

            console.error('Expense operation failed:', error.message);

            return errorResponse(
                res, 'Failed to process expense request', 500
            );
        }
    };
}

export const listExpenseCategories = handler(
    req => getExpenseCategories(req.user.id),
    'Expense categories retrieved successfully'
);

export const createExpense = handler(
    req => recordExpense(
        req.user.id,
        req.body,
        req.get('Idempotency-Key')
    ),
    'Expense recorded successfully',
    201
);

export const listExpenses = handler(
    req => getExpenses(req.user.id, req.query),
    'Expenses retrieved successfully'
);

export const expenseDetails = handler(
    req => getExpenseDetails(req.user.id, req.params.id),
    'Expense retrieved successfully'
);

export const reverseExpenseController = handler(
    req => reverseExpense(
        req.user.id,
        req.params.id,
        req.body,
        req.get('Idempotency-Key')
    ),
    'Expense reversed successfully',
    201
);


// Preview expense without changing financial records.
export const previewExpense = handler(
    req => recordExpense(
        req.user.id,
        req.body,
        req.get('Idempotency-Key'),
        true
    ),
    'Expense preview retrieved successfully'
);
