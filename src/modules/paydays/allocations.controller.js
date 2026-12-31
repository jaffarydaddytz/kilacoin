import {
    addDestination,
    getDestinations,
    allocatePayday,
    getPaydayAllocations
} from './allocations.service.js';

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
            if ([400, 404, 409].includes(error.statusCode)) {
                return errorResponse(
                    res, error.message, error.statusCode
                );
            }

            console.error('Allocation error:', error.message);

            return errorResponse(
                res, 'Failed to process allocation request', 500
            );
        }
    };
}

export const createDestinationController = handler(
    req => addDestination(req.user.id, req.body),
    'Destination created successfully',
    201
);

export const listDestinationsController = handler(
    req => getDestinations(req.user.id),
    'Destinations retrieved successfully'
);

export const createAllocationController = handler(
    req => allocatePayday(req.user.id, req.params.id, req.body),
    'Payday allocated successfully',
    201
);

export const listAllocationsController = handler(
    req => getPaydayAllocations(req.user.id, req.params.id),
    'Payday allocations retrieved successfully'
);
