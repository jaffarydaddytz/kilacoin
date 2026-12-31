
import {
    findIncomeCategories,
    createPayday,
    findPaydays
} from './paydays.repository.js';

// Validate UUID format
const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateUUID(value, label) {

    if (
        typeof value !== 'string' ||
        !uuidPattern.test(value)
    ) {
        const error = new Error('Invalid ' + label);
        error.statusCode = 400;
        throw error;
    }
}

// Retrieve available income categories
export const getIncomeCategories = async (userId) => {
    return findIncomeCategories(userId);
};

// Create a completed Payday
export const recordPayday = async (
    userId,
    data,
    idempotencyKey
) => {

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        const error = new Error('Invalid Payday data');
        error.statusCode = 400;
        throw error;
    }

    const allowedFields = [
        'category_id',
        'receiving_account_id',
        'amount',
        'received_at',
        'description'
    ];

    if (Object.keys(data).some(key => !allowedFields.includes(key))) {
        const error = new Error('Unsupported Payday fields');
        error.statusCode = 400;
        throw error;
    }

    // Validate identifiers
    validateUUID(data.category_id, 'income category');
    validateUUID(data.receiving_account_id, 'receiving account');
    validateUUID(idempotencyKey, 'idempotency key');

    // Validate positive financial amount
    if (
        !['number', 'string'].includes(typeof data.amount) ||
        !/^[0-9]{1,15}(\.[0-9]{1,4})?$/.test(String(data.amount)) ||
        /^0+(\.0+)?$/.test(String(data.amount))
    ) {
        const error = new Error('Invalid Payday amount');
        error.statusCode = 400;
        throw error;
    }

    // Reject unsafe numeric precision
    if (
        typeof data.amount === 'number' &&
        !Number.isSafeInteger(data.amount)
    ) {
        const error = new Error(
            'Submit decimal amounts as strings'
        );
        error.statusCode = 400;
        throw error;
    }

    // Validate optional description
    if (
        data.description != null &&
        (
            typeof data.description !== 'string' ||
            data.description.trim().length > 2000
        )
    ) {
        const error = new Error('Invalid Payday description');
        error.statusCode = 400;
        throw error;
    }

    // Validate receipt timestamp
    let receivedAt = new Date();

    if (data.received_at !== undefined) {

        if (
            typeof data.received_at !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(data.received_at)
        ) {
            const error = new Error('Invalid receipt timestamp');
            error.statusCode = 400;
            throw error;
        }

        receivedAt = new Date(data.received_at);

        const datePart = data.received_at.slice(0, 10);
        const calendarDate = new Date(datePart + 'T00:00:00Z');

        if (
            Number.isNaN(receivedAt.getTime()) ||
            Number.isNaN(calendarDate.getTime()) ||
            calendarDate.toISOString().slice(0, 10) !== datePart ||
            receivedAt.getTime() > Date.now()
        ) {
            const error = new Error(
                'Receipt date must be valid and cannot be in the future'
            );
            error.statusCode = 400;
            throw error;
        }
    }

    // Prepare normalized financial data
    return createPayday(userId, {
        category_id: data.category_id,
        receiving_account_id: data.receiving_account_id,
        amount: String(data.amount),
        received_at: receivedAt.toISOString(),
        description: data.description?.trim() || null,
        idempotency_key: idempotencyKey.toLowerCase()
    });
};

// Retrieve all completed Paydays
export const getPaydays = async (userId) => {
    return findPaydays(userId);
};

// Retrieve individual Payday
export const getPaydayById = async (userId, paydayId) => {

    validateUUID(paydayId, 'Payday ID');

    const records = await findPaydays(userId, paydayId);

    if (!records.length) {
        const error = new Error('Payday not found');
        error.statusCode = 404;
        throw error;
    }

    return records[0];
};
