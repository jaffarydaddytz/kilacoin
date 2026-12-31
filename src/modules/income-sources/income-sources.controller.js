import {
    createUserIncomeSource,
    getUserIncomeSources,
    getUserIncomeSource,
    editUserIncomeSource,
    archiveUserIncomeSource,
    restoreUserIncomeSource
} from './income-sources.service.js';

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

            console.error('Income source error:', error.message);

            return errorResponse(
                res, 'Failed to process income source', 500
            );
        }
    };
}

export const createIncomeSource = handler(
    req => createUserIncomeSource(req.user.id, req.body),
    'Income source created successfully',
    201
);

export const listIncomeSources = handler(
    req => getUserIncomeSources(req.user.id, req.query),
    'Income sources retrieved successfully'
);

export const incomeSourceDetails = handler(
    req => getUserIncomeSource(req.user.id, req.params.id),
    'Income source retrieved successfully'
);

export const editIncomeSource = handler(
    req => editUserIncomeSource(
        req.user.id, req.params.id, req.body
    ),
    'Income source updated successfully'
);

export const archiveIncomeSource = handler(
    req => archiveUserIncomeSource(req.user.id, req.params.id),
    'Income source archived successfully'
);

export const restoreIncomeSource = handler(
    req => restoreUserIncomeSource(req.user.id, req.params.id),
    'Income source restored successfully'
);
