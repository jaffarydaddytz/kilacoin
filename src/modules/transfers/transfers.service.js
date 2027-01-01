import {
    fail,
    insertTransfer,
    findTransfers,
    reverseTransferRecord
} from './transfers.repository.js';

function validateId(value) {

    const pattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Invalid or missing UUID');
    }

    return value.toLowerCase();
}

function validateBody(data, allowed) {

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('Invalid request body');
    }

    if (Object.keys(data).some(field => !allowed.includes(field))) {
        fail('Unsupported request field');
    }
}

function validateAmount(value, allowZero = false) {

    if (
        typeof value !== 'string' &&
        !Number.isSafeInteger(value)
    ) {
        fail('Invalid monetary amount');
    }

    const amount = String(value);

    if (!/^\d{1,15}(\.\d{1,4})?$/.test(amount)) {
        fail('Invalid monetary amount');
    }

    if (!allowZero && !/[1-9]/.test(amount)) {
        fail('Amount must be greater than zero');
    }

    return amount;
}

function validateText(value) {

    if (value == null) return null;

    if (typeof value !== 'string' || value.trim().length > 2000) {
        fail('Invalid description');
    }

    return value.trim() || null;
}

function validateDate(value) {

    if (value == null) return new Date().toISOString();

    const pattern =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Invalid transaction date or timezone');
    }

    const date = new Date(value);
    const day = new Date(value.slice(0,10) + 'T00:00:00Z');

    if (
        !Number.isFinite(date.getTime()) ||
        !Number.isFinite(day.getTime()) ||
        day.toISOString().slice(0,10) !== value.slice(0,10) ||
        Number(value.slice(11,13)) > 23 ||
        date.getTime() > Date.now()
    ) {
        fail('Invalid or future transaction date');
    }

    return date.toISOString();
}

export const recordTransfer = async (userId, data, key, preview = false) => {

    validateBody(data, [
        'source_account_id',
        'destination_account_id',
        'amount',
        'fee_amount',
        'fee_category_id',
        'description',
        'confirmation',
        'occurred_at'
    ]);

    const sourceId = validateId(data.source_account_id);
    const destinationId = validateId(data.destination_account_id);

    if (sourceId === destinationId) {
        fail('Source and destination accounts must be different');
    }

    const fee = validateAmount(data.fee_amount ?? '0', true);

    const hasFee = /[1-9]/.test(fee);

    if (!hasFee && data.fee_category_id != null) {
        fail('Fee category requires a fee amount');
    }

    return insertTransfer(userId, {
        source_account_id: sourceId,
        destination_account_id: destinationId,
        amount: validateAmount(data.amount),
        fee_amount: fee,
        has_fee: hasFee,
        fee_category_id: hasFee
            ? validateId(data.fee_category_id)
            : null,
        description: validateText(data.description),
        occurred_at: validateDate(
            data.occurred_at ?? data.confirmation?.occurred_at
        ),
        key: validateId(key)
    }, {
        preview,
        confirmation: data.confirmation
    });
};

export const getTransfers = (userId, query) => {

    const limit = query.limit ?? '50';
    const offset = query.offset ?? '0';

    if (
        typeof limit !== 'string' ||
        typeof offset !== 'string' ||
        !/^\d+$/.test(limit) ||
        !/^\d+$/.test(offset) ||
        Number(limit) < 1 ||
        Number(limit) > 100 ||
        !Number.isSafeInteger(Number(offset))
    ) {
        fail('Invalid pagination');
    }

    return findTransfers(
        userId, null, Number(limit), Number(offset)
    );
};

export const getTransferDetails = (userId, id) =>
    findTransfers(userId, validateId(id));

export const reverseTransfer = (userId, id, data, key) => {

    validateBody(data, ['reason']);

    const reason = validateText(data.reason);

    if (!reason) {
        fail('Transfer reversal reason is required');
    }

    return reverseTransferRecord(
        userId,
        validateId(id),
        reason,
        validateId(key)
    );
};
