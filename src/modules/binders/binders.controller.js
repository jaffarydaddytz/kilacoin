import {
    createBinder,
    getBinders,
    getBinder,
    createEnvelope,
    getEnvelopes,
    moveReservation,
    getEnvelopeHistory
} from './binders.service.js';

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

            console.error('Binder operation error:', error.message);

            return errorResponse(
                res, 'Failed to process binder request', 500
            );
        }
    };
}

export const addBinder = handler(
    req => createBinder(req.user.id, req.body),
    'Money binder created successfully',
    201
);

export const listBinders = handler(
    req => getBinders(req.user.id),
    'Money binders retrieved successfully'
);

export const binderDetails = handler(
    req => getBinder(req.user.id, req.params.id),
    'Money binder retrieved successfully'
);

export const addEnvelope = handler(
    req => createEnvelope(req.user.id, req.params.id, req.body),
    'Envelope created successfully',
    201
);

export const listEnvelopes = handler(
    req => getEnvelopes(req.user.id, req.params.id),
    'Envelopes retrieved successfully'
);

export const allocateEnvelope = handler(
    req => moveReservation(
        req.user.id, req.params.id, req.body, 'ALLOCATE'
    ),
    'Money reserved successfully',
    201
);

export const releaseEnvelope = handler(
    req => moveReservation(
        req.user.id, req.params.id, req.body, 'RELEASE'
    ),
    'Money released successfully',
    201
);

export const envelopeHistory = handler(
    req => getEnvelopeHistory(req.user.id, req.params.id),
    'Envelope history retrieved successfully'
);
