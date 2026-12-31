import {
    fail,
    insertIncomeSource,
    findIncomeSources,
    findIncomeSourceById,
    updateIncomeSource,
    changeIncomeSourceStatus
} from './income-sources.repository.js';

function validateId(value) {

    const pattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (typeof value !== 'string' || !pattern.test(value)) {
        fail('Invalid income source ID');
    }

    return value.toLowerCase();
}

function validateBody(data) {

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('Invalid request body');
    }

    const fields = Object.keys(data);

    if (
        !fields.length ||
        fields.some(field => !['name','description'].includes(field))
    ) {
        fail('Invalid income source fields');
    }
}

function validateName(value) {

    if (
        typeof value !== 'string' ||
        !value.trim() ||
        value.trim().length > 150 ||
        value.includes('\0')
    ) {
        fail('Income source name must contain 1 to 150 characters');
    }

    return value.trim();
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

export const createUserIncomeSource = async (userId, data) => {

    validateBody(data);

    return insertIncomeSource(userId, {
        name: validateName(data.name),
        description: validateDescription(data.description)
    });
};

export const getUserIncomeSources = async (userId, query) => {

    const status = query.status ?? 'ACTIVE';

    if (!['ACTIVE','ARCHIVED','ALL'].includes(status)) {
        fail('Invalid income source status');
    }

    return findIncomeSources(userId, status);
};

export const getUserIncomeSource = async (userId, sourceId) => {
    return findIncomeSourceById(userId, validateId(sourceId));
};

export const editUserIncomeSource = async (
    userId, sourceId, data
) => {

    validateId(sourceId);
    validateBody(data);

    const changes = {};

    if (Object.hasOwn(data, 'name')) {
        changes.name = validateName(data.name);
    }

    if (Object.hasOwn(data, 'description')) {
        changes.description = validateDescription(data.description);
    }

    return updateIncomeSource(userId, sourceId, changes);
};

export const archiveUserIncomeSource = async (userId, sourceId) => {
    return changeIncomeSourceStatus(
        userId, validateId(sourceId), 'ARCHIVED'
    );
};

export const restoreUserIncomeSource = async (userId, sourceId) => {
    return changeIncomeSourceStatus(
        userId, validateId(sourceId), 'ACTIVE'
    );
};
