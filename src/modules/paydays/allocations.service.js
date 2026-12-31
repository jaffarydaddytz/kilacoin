import {
    createDestination,
    findDestinations,
    createAllocation,
    findAllocations
} from './allocations.repository.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(message) {
    const error = new Error(message);
    error.statusCode = 400;
    throw error;
}

function validateId(value) {
    if (typeof value !== 'string' || !uuid.test(value)) {
        invalid('Invalid ID');
    }
}

function validateBody(data, allowed) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        invalid('Invalid request body');
    }

    if (Object.keys(data).some(key => !allowed.includes(key))) {
        invalid('Unsupported request field');
    }
}

function description(value) {
    if (value == null) return null;

    if (typeof value !== 'string' || value.trim().length > 2000) {
        invalid('Invalid description');
    }

    return value.trim() || null;
}

export const addDestination = async (userId, data) => {

    validateBody(data, [
        'name', 'destination_type', 'linked_id', 'description'
    ]);

    if (
        typeof data.name !== 'string' ||
        !data.name.trim() ||
        data.name.trim().length > 150
    ) {
        invalid('Invalid destination name');
    }

    const types = [
        'ACCOUNT', 'ENVELOPE', 'DEBT',
        'PERSON', 'EXPENSE', 'OTHER'
    ];

    if (!types.includes(data.destination_type)) {
        invalid('Invalid destination type');
    }

    if (['EXPENSE', 'OTHER'].includes(data.destination_type)) {
        if (data.linked_id != null) {
            invalid('This destination does not require a linked ID');
        }
    } else {
        validateId(data.linked_id);
    }

    return createDestination(userId, {
        name: data.name.trim(),
        destination_type: data.destination_type,
        linked_id: data.linked_id ?? null,
        description: description(data.description)
    });
};

export const getDestinations = async userId => {
    return findDestinations(userId);
};

export const allocatePayday = async (userId, receiptId, data) => {

    validateId(receiptId);

    validateBody(data, [
        'destination_id', 'amount', 'description', 'transfer_id'
    ]);

    validateId(data.destination_id);
    if (data.transfer_id != null) validateId(data.transfer_id);

    if (
        typeof data.amount !== 'string' &&
        !Number.isSafeInteger(data.amount)
    ) {
        invalid('Invalid allocation amount');
    }

    const amount = String(data.amount);

    if (
        !/^\d{1,15}(\.\d{1,4})?$/.test(amount) ||
        !/[1-9]/.test(amount)
    ) {
        invalid('Allocation amount must be greater than zero');
    }

    return createAllocation(userId, receiptId, {
        destination_id: data.destination_id,
        transfer_id: data.transfer_id ?? null,
        amount,
        description: description(data.description)
    });
};

export const getPaydayAllocations = async (userId, receiptId) => {
    validateId(receiptId);
    return findAllocations(userId, receiptId);
};
