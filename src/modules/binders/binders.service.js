import {
    provisionCashBinders,
    insertManyEnvelopes
} from './binders.repository.js';

import {
    fail,
    insertBinder,
    findBinders,
    insertEnvelope,
    findEnvelopes,
    changeReservation,
    findEnvelopeHistory
} from './binders.repository.js';

function validateId(value) {
    const pattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Invalid ID');
    }

    return value;
}

function validateBody(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('Invalid request body');
    }

    if (Object.keys(data).some(key => !fields.includes(key))) {
        fail('Unsupported request field');
    }
}

function validateName(name) {
    if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.trim().length > 150
    ) {
        fail('Invalid name');
    }

    return name.trim();
}

function validateDescription(value) {
    if (value == null) return null;

    if (typeof value !== 'string' || value.trim().length > 2000) {
        fail('Invalid description');
    }

    return value.trim() || null;
}

function validateAmount(value) {

    if (
        typeof value !== 'string' &&
        !Number.isSafeInteger(value)
    ) {
        fail('Invalid amount');
    }

    const amount = String(value);

    if (
        !/^\d{1,15}(\.\d{1,4})?$/.test(amount) ||
        !/[1-9]/.test(amount)
    ) {
        fail('Amount must be greater than zero');
    }

    return amount;
}

export const createBinder = async (userId, data) => {

    validateBody(data, ['account_id', 'name', 'description']);

    return insertBinder(userId, {
        account_id: validateId(data.account_id),
        name: validateName(data.name),
        description: validateDescription(data.description)
    });
};

export const getBinders = userId => findBinders(userId);

export const getBinder = (userId, id) =>
    findBinders(userId, validateId(id));

export const createEnvelope = async (userId, binderId, data) => {

    validateId(binderId);

    validateBody(data, [
        'name',
        'description',
        'allocation_period',
        'target_amount',
        'carry_forward'
    ]);

    const period = data.allocation_period ?? 'MONTHLY';

    if (!['DAILY','WEEKLY','MONTHLY','ONE_TIME'].includes(period)) {
        fail('Invalid allocation period');
    }

    if (
        data.carry_forward != null &&
        typeof data.carry_forward !== 'boolean'
    ) {
        fail('Invalid carry forward value');
    }

    return insertEnvelope(userId, binderId, {
        name: validateName(data.name),
        description: validateDescription(data.description),
        allocation_period: period,
        target_amount: data.target_amount == null
            ? null
            : validateAmount(data.target_amount),
        carry_forward: data.carry_forward ?? true
    });
};

export const getEnvelopes = (userId, binderId) =>
    findEnvelopes(userId, validateId(binderId));

export const moveReservation = async (
    userId, envelopeId, data, type
) => {
    validateId(envelopeId);

    validateBody(data, ['amount', 'description']);

    if (!['ALLOCATE','RELEASE'].includes(type)) {
        fail('Invalid reservation operation');
    }

    return changeReservation(
        userId,
        envelopeId,
        validateAmount(data.amount),
        type,
        validateDescription(data.description)
    );
};

export const getEnvelopeHistory = (userId, envelopeId) =>
    findEnvelopeHistory(userId, validateId(envelopeId));


// Prepare default cash binder and link existing cash accounts.
export const ensureUserBinders = async (userId) => {
    return provisionCashBinders(userId);
};

// Validate bulk envelope creation.
export const createManyEnvelopes = async (
    userId,
    binderId,
    data
) => {

    validateId(binderId);

    validateBody(data, ['names']);

    if (!Array.isArray(data.names)) {
        fail('Envelope names must be an array');
    }

    if (data.names.length === 0) {
        fail('Provide at least one envelope name');
    }

    if (data.names.length > 100) {
        fail('Maximum 100 envelopes per request');
    }

    const names = data.names.map(name => {

        if (
            typeof name !== 'string' ||
            /[\r\n\u0000]/.test(name)
        ) {
            fail('Invalid envelope name');
        }

        return validateName(name);
    });

    const normalized = names.map(
        name => name.toLowerCase()
    );

    if (new Set(normalized).size !== normalized.length) {
        fail('Duplicate envelope names', 409);
    }

    return insertManyEnvelopes(
        userId,
        binderId,
        names
    );
};
