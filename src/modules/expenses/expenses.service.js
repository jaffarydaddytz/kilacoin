import {
    fail,
    findExpenseCategories,
    insertExpense,
    findExpenses,
    reverseExpenseRecord
} from './expenses.repository.js';

function validateId(value) {
    const pattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Invalid or missing UUID');
    }

    return value.toLowerCase();
}

function validateBody(data, fields) {

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('Invalid request body');
    }

    if (Object.keys(data).some(key => !fields.includes(key))) {
        fail('Unsupported request field');
    }
}

function validateAmount(value) {

    if (
        typeof value !== 'string' &&
        !Number.isSafeInteger(value)
    ) {
        fail('Invalid expense amount');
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

function validateDate(value) {

    if (value == null) return new Date().toISOString();

    const pattern =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Provide a valid date and timezone');
    }

    const date = new Date(value);

    const calendar = new Date(value.slice(0,10) + 'T00:00:00Z');

    if (
        !Number.isFinite(date.getTime()) ||
        !Number.isFinite(calendar.getTime()) ||
        calendar.toISOString().slice(0,10) !== value.slice(0,10) ||
        Number(value.slice(11,13)) > 23
    ) {
        fail('Invalid expense date');
    }

    if (date.getTime() > Date.now()) {
        fail('Expense date cannot be in the future');
    }

    return date.toISOString();
}

function validateDescription(value) {
    if (value == null) return null;

    if (typeof value !== 'string' || value.trim().length > 2000) {
        fail('Invalid description');
    }

    return value.trim() || null;
}

export const getExpenseCategories = userId =>
    findExpenseCategories(userId);

export const recordExpense = async (userId, data, key, preview = false) => {

    validateBody(data, [
        'account_id',
        'category_id',
        'envelope_id',
        'amount',
        'description',
        'confirmation',
        'occurred_at'
    ]);

    return insertExpense(userId, {
        account_id: validateId(data.account_id),
        category_id: validateId(data.category_id),
        envelope_id: data.envelope_id == null
            ? null
            : validateId(data.envelope_id),
        amount: validateAmount(data.amount),
        description: validateDescription(data.description),
        occurred_at: validateDate(data.occurred_at),
        idempotency_key: validateId(key)
    }, {
        preview,
        confirmation: data.confirmation
    });
};

export const getExpenses = async (userId, query) => {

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

    return findExpenses(
        userId, null, Number(limit), Number(offset)
    );
};

export const getExpenseDetails = (userId, expenseId) =>
    findExpenses(userId, validateId(expenseId));

export const reverseExpense = async (userId, expenseId, data, key) => {

    validateBody(data, ['reason']);

    const reason = validateDescription(data.reason);

    if (!reason) {
        fail('Reversal reason is required');
    }

    return reverseExpenseRecord(
        userId,
        validateId(expenseId),
        reason,
        validateId(key)
    );
};
