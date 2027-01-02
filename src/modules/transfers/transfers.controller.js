import {
    recordTransfer,
    getTransfers,
    getTransferDetails,
    reverseTransfer
} from './transfers.service.js';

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

            console.error('Transfer error:', error.message);

            return errorResponse(
                res, 'Failed to process transfer', 500
            );
        }
    };
}

export const createTransfer = handler(
    req => recordTransfer(
        req.user.id,
        req.body,
        req.get('Idempotency-Key')
    ),
    'Transfer recorded successfully',
    201
);

export const listTransfers = handler(
    req => getTransfers(req.user.id, req.query),
    'Transfers retrieved successfully'
);

export const transferDetails = handler(
    req => getTransferDetails(req.user.id, req.params.id),
    'Transfer retrieved successfully'
);

export const reverseTransferController = handler(
    req => reverseTransfer(
        req.user.id,
        req.params.id,
        req.body,
        req.get('Idempotency-Key')
    ),
    'Transfer reversed successfully',
    201
);


// Preview a transfer before confirmation
export const previewTransfer = handler(
    req => recordTransfer(
        req.user.id,
        req.body,
        req.get('Idempotency-Key'),
        true
    ),
    'Transfer preview'
);
