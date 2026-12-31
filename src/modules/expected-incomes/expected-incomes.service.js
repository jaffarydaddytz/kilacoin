import {
    fail,
    insertExpectedIncome,
    findExpectedIncomes,
    summarizeExpectedIncomes,
    updateExpectedIncome,
    cancelExpectedIncome
} from './expected-incomes.repository.js';

const confidenceLevels = [
    'CONFIRMED',
    'LIKELY',
    'UNCERTAIN',
    'EXPECTED'
];

const statuses = [
    'EXPECTED',
    'PARTIALLY_RECEIVED',
    'RECEIVED',
    'CANCELLED'
];

function validateId(value) {

    const pattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Invalid ID');
    }

    return value.toLowerCase();
}

function validateAmount(value) {

    if (
        typeof value !== 'string' &&
        !Number.isSafeInteger(value)
    ) {
        fail('Invalid expected amount');
    }

    const amount = String(value);

    if (
        !/^\d{1,15}(\.\d{1,4})?$/.test(amount) ||
        !/[1-9]/.test(amount)
    ) {
        fail('Expected amount must be greater than zero');
    }

    return amount;
}

function validateDate(value) {

    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        value.startsWith('0000')
    ) {
        fail('Expected date must use YYYY-MM-DD');
    }

    const date = new Date(value + 'T00:00:00Z');

    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0,10) !== value
    ) {
        fail('Invalid calendar date');
    }

    return value;
}

function validateCurrency(value) {

    if (
        typeof value !== 'string' ||
        !/^[A-Za-z]{3}$/.test(value)
    ) {
        fail('Invalid currency');
    }

    return value.toUpperCase();
}

function validateConfidence(value) {

    if (!confidenceLevels.includes(value)) {
        fail('Invalid confidence level');
    }

    return value;
}

function validateDescription(value) {

    if (value == null) return null;

    if (
        typeof value !== 'string' ||
        value.trim().length > 2000 ||
        value.includes('\0')
    ) {
        fail('Invalid description');
    }

    return value.trim() || null;
}

function validateData(data, partial = false) {

    const allowed = [
        'income_source_id',
        'expected_amount',
        'currency',
        'expected_date',
        'confidence',
        'description'
    ];

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('Invalid request body');
    }

    const fields = Object.keys(data);

    if (
        !fields.length ||
        fields.some(field => !allowed.includes(field))
    ) {
        fail('Invalid expected income fields');
    }

    const output = {};

    if (!partial || Object.hasOwn(data,'income_source_id')) {
        output.income_source_id = validateId(data.income_source_id);
    }

    if (!partial || Object.hasOwn(data,'expected_amount')) {
        output.expected_amount = validateAmount(data.expected_amount);
    }

    if (!partial || Object.hasOwn(data,'expected_date')) {
        output.expected_date = validateDate(data.expected_date);
    }

    if (Object.hasOwn(data,'currency')) {
        output.currency = validateCurrency(data.currency);
    } else if (!partial) {
        output.currency = null;
    }

    if (Object.hasOwn(data,'confidence')) {
        output.confidence = validateConfidence(data.confidence);
    } else if (!partial) {
        output.confidence = 'EXPECTED';
    }

    if (!partial || Object.hasOwn(data,'description')) {
        output.description = validateDescription(data.description);
    }

    return output;
}

function validateFilters(query, summary = false) {

    const filters = {};

    const allowed = [
        'from','to','income_source_id','confidence'
    ];

    if (!summary) {
        allowed.push('status','limit','offset');
    }

    if (Object.keys(query).some(key => !allowed.includes(key))) {
        fail('Unsupported filter');
    }

    if (query.from !== undefined) {
        filters.from = validateDate(query.from);
    }

    if (query.to !== undefined) {
        filters.to = validateDate(query.to);
    }

    if (filters.from && filters.to && filters.from > filters.to) {
        fail('Invalid date range');
    }

    if (query.income_source_id !== undefined) {
        filters.income_source_id = validateId(query.income_source_id);
    }

    if (query.confidence !== undefined) {
        filters.confidence = validateConfidence(query.confidence);
    }

    if (!summary) {

        if (query.status !== undefined) {
            if (!statuses.includes(query.status)) {
                fail('Invalid expected income status');
            }

            filters.status = query.status;
        }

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

        filters.limit = Number(limit);
        filters.offset = Number(offset);
    }

    return filters;
}

export const createUserExpectedIncome = (userId, data) =>
    insertExpectedIncome(userId, validateData(data));

export const getUserExpectedIncomes = (userId, query) =>
    findExpectedIncomes(userId, validateFilters(query));

export const getExpectedIncomeSummary = (userId, query) =>
    summarizeExpectedIncomes(userId, validateFilters(query, true));

export const getUserExpectedIncome = (userId, id) =>
    findExpectedIncomes(userId, {}, validateId(id));

export const editUserExpectedIncome = (userId, id, data) =>
    updateExpectedIncome(
        userId,
        validateId(id),
        validateData(data, true)
    );

export const cancelUserExpectedIncome = (userId, id) =>
    cancelExpectedIncome(userId, validateId(id));
