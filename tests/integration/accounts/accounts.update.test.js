import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { pool } from '../../../src/config/database.js';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;
let userId;
let fixturesCreated = false;

// Generate unique test identifiers
const testId = randomUUID();
const accountId = randomUUID();
const activeAccountId = randomUUID();
const archivedAccountId = randomUUID();
const duplicateAccountId = randomUUID();
const otherAccountId = randomUUID();
const otherUserId = randomUUID();
const transactionId = randomUUID();

// Authenticate and prepare temporary records
before(async () => {

    // Restrict testing to development
    if (process.env.NODE_ENV !== 'development') {
        throw new Error('Development environment required');
    }

    // Authenticate test user
    const response = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: process.env.TEST_USER_EMAIL,
            password: process.env.TEST_USER_PASSWORD
        })
    });

    const result = await response.json();

    if (!response.ok || !result.data?.token || !result.data?.user?.id) {
        throw new Error(`Login failed: ${result.message}`);
    }

    token = result.data.token;
    userId = result.data.user.id;

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        // Verify database
        const database = await client.query(
            'SELECT current_database() AS name'
        );

        if (database.rows[0].name !== 'kilacoin') {
            throw new Error('Unexpected database');
        }

        // Create temporary second user
        await client.query(
            `INSERT INTO users (
                id, first_name, last_name,
                email, password_hash, status
            )
            VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                otherUserId,
                'Temporary',
                'User',
                `${otherUserId}@example.invalid`,
                'disabled-test-account',
                'INACTIVE'
            ]
        );

        // Create temporary financial accounts
        const accounts = [
            [accountId, userId, `Editable ${testId}`, 'ACTIVE'],
            [activeAccountId, userId, `Activity ${testId}`, 'ACTIVE'],
            [archivedAccountId, userId, `Archived ${testId}`, 'ARCHIVED'],
            [duplicateAccountId, userId, `Existing ${testId}`, 'ACTIVE'],
            [otherAccountId, otherUserId, `Private ${testId}`, 'ACTIVE']
        ];

        for (const [id, owner, name, status] of accounts) {

            await client.query(
                `INSERT INTO accounts (
                    id,
                    user_id,
                    money_type_id,
                    name,
                    opening_balance,
                    description,
                    status,
                    archived_at
                )
                VALUES (
                    $1, $2, 1, $3, 100000,
                    'Original description', $4,
                    CASE WHEN $4::varchar = 'ARCHIVED'
                         THEN NOW() ELSE NULL END
                )`,
                [id, owner, name, status]
            );
        }

        // Create a posted financial transaction
        await client.query(
            `INSERT INTO transactions (
                id,
                user_id,
                transaction_type,
                amount,
                currency,
                transaction_date,
                status
            )
            VALUES (
                $1, $2, 'ADJUSTMENT',
                5000, 'TZS', CURRENT_DATE, 'POSTED'
            )`,
            [transactionId, userId]
        );

        // Link transaction to account with financial activity
        await client.query(
            `INSERT INTO transaction_entries (
                user_id,
                transaction_id,
                account_id,
                signed_amount,
                currency
            )
            VALUES ($1, $2, $3, 5000, 'TZS')`,
            [userId, transactionId, activeAccountId]
        );

        await client.query('COMMIT');

        fixturesCreated = true;

        console.log('Temporary test records created.');

    } catch (error) {

        await client.query('ROLLBACK');
        throw error;

    } finally {
        client.release();
    }
});

// Reusable account update request
const updateAccount = async (id, data, authenticated = true) => {

    const headers = {
        'Content-Type': 'application/json'
    };

    if (authenticated) {
        headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${BASE_URL}/accounts/${id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(data)
    });

    const body = await response.text();

    if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(
            `HTTP ${response.status}: ${body.slice(0, 200)}`
        );
    }

    return {
        status: response.status,
        result: JSON.parse(body)
    };
};

// Verify expected HTTP response
const checkStatus = (response, expected) => {

    if (response.status !== expected) {
        throw new Error(
            `Expected HTTP ${expected}, received ${response.status}: ${response.result.message}`
        );
    }
};

// Retrieve database record for verification
const getRecord = async (id) => {

    const result = await pool.query(
        `SELECT
            id,
            name,
            description,
            currency,
            provider_name,
            money_type_id,
            opening_balance,
            status
         FROM accounts
         WHERE id = $1`,
        [id]
    );

    return result.rows[0];
};

// 1. Update account name
test('Update account name', async () => {

    const name = `Updated Wallet ${testId}`;

    const response = await updateAccount(accountId, { name });

    checkStatus(response, 200);

    const saved = await getRecord(accountId);

    if (saved.name !== name) {
        throw new Error('Account name was not updated');
    }
});

// 2. Update multiple fields
test('Update multiple account fields', async () => {

    const response = await updateAccount(accountId, {
        provider_name: 'CRDB',
        description: 'Updated description'
    });

    checkStatus(response, 200);

    const saved = await getRecord(accountId);

    if (
        saved.provider_name !== 'CRDB' ||
        saved.description !== 'Updated description'
    ) {
        throw new Error('Multiple field update failed');
    }
});

// 3. Preserve omitted fields
test('Preserve omitted account fields', async () => {

    const original = await getRecord(accountId);

    const response = await updateAccount(accountId, {
        description: 'New description'
    });

    checkStatus(response, 200);

    const saved = await getRecord(accountId);

    if (
        saved.name !== original.name ||
        saved.money_type_id !== original.money_type_id ||
        saved.opening_balance !== original.opening_balance ||
        saved.currency !== original.currency ||
        saved.provider_name !== original.provider_name
    ) {
        throw new Error('An omitted field was modified');
    }
});

// 4. Clear optional information
test('Clear optional account information', async () => {

    const response = await updateAccount(accountId, {
        description: null
    });

    checkStatus(response, 200);

    const saved = await getRecord(accountId);

    if (saved.description !== null) {
        throw new Error('Description was not cleared');
    }
});

// 5. Correct opening balance before financial activity
test('Correct opening balance before activity', async () => {

    const response = await updateAccount(accountId, {
        opening_balance: '250000'
    });

    checkStatus(response, 200);

    const saved = await getRecord(accountId);

    if (saved.opening_balance !== '250000.0000') {
        throw new Error('Opening balance correction failed');
    }
});

// 6. Change money type before financial activity
test('Change money type before activity', async () => {

    const response = await updateAccount(accountId, {
        money_type_id: 2
    });

    checkStatus(response, 200);

    const saved = await getRecord(accountId);

    if (saved.money_type_id !== 2) {
        throw new Error('Money type was not changed');
    }
});

// 7. Protect opening balance after financial activity
test('Reject opening balance change after activity', async () => {

    const response = await updateAccount(activeAccountId, {
        opening_balance: '999999'
    });

    checkStatus(response, 409);

    const saved = await getRecord(activeAccountId);

    if (saved.opening_balance !== '100000.0000') {
        throw new Error('Protected opening balance was modified');
    }
});

// 8. Protect money type after financial activity
test('Reject money type change after activity', async () => {

    const response = await updateAccount(activeAccountId, {
        money_type_id: 3
    });

    checkStatus(response, 409);

    const saved = await getRecord(activeAccountId);

    if (saved.money_type_id !== 1) {
        throw new Error('Protected money type was modified');
    }
});

// 9. Reject duplicate account name
test('Reject duplicate account name', async () => {

    const response = await updateAccount(accountId, {
        name: `EXISTING ${testId}`
    });

    checkStatus(response, 409);
});

// 10. Reject protected fields
test('Reject protected account fields', async () => {

    const protectedFields = [
        { currency: 'USD' },
        { user_id: otherUserId },
        { status: 'ARCHIVED' },
        { current_balance: 900000 },
        { opening_balance_date: '2025-01-01' }
    ];

    for (const field of protectedFields) {

        const response = await updateAccount(accountId, field);

        checkStatus(response, 400);
    }
});

// 11. Reject empty update request
test('Reject empty account update', async () => {

    const response = await updateAccount(accountId, {});

    checkStatus(response, 400);
});

// 12. Protect archived accounts
test('Reject archived account modification', async () => {

    const response = await updateAccount(archivedAccountId, {
        name: 'Unauthorized archived edit'
    });

    checkStatus(response, 409);

    const saved = await getRecord(archivedAccountId);

    if (saved.name !== `Archived ${testId}`) {
        throw new Error('Archived account was modified');
    }
});

// 13. Prevent cross-user account modification
test('Prevent cross-user account modification', async () => {

    const response = await updateAccount(otherAccountId, {
        name: 'Unauthorized modification'
    });

    checkStatus(response, 404);

    const saved = await getRecord(otherAccountId);

    if (saved.name !== `Private ${testId}`) {
        throw new Error('Another user account was modified');
    }
});

// 14. Reject unauthenticated modification
test('Reject account update without token', async () => {

    const response = await updateAccount(
        accountId,
        { name: 'Unauthorized modification' },
        false
    );

    checkStatus(response, 401);
});

// Remove temporary records after testing
after(async () => {

    try {

        if (fixturesCreated) {

            const client = await pool.connect();

            try {

                await client.query('BEGIN');

                // Remove temporary transaction entries
                await client.query(
                    `DELETE FROM transaction_entries
                     WHERE transaction_id = $1
                     AND user_id = $2`,
                    [transactionId, userId]
                );

                // Remove temporary transaction
                await client.query(
                    `DELETE FROM transactions
                     WHERE id = $1
                     AND user_id = $2`,
                    [transactionId, userId]
                );

                // Remove only generated test accounts
                await client.query(
                    `DELETE FROM accounts
                     WHERE id = ANY($1::uuid[])
                     AND user_id = ANY($2::uuid[])`,
                    [
                        [
                            accountId,
                            activeAccountId,
                            archivedAccountId,
                            duplicateAccountId,
                            otherAccountId
                        ],
                        [userId, otherUserId]
                    ]
                );

                // Remove temporary user
                await client.query(
                    'DELETE FROM users WHERE id = $1',
                    [otherUserId]
                );

                await client.query('COMMIT');

                console.log('Temporary test records removed.');

            } catch (error) {

                await client.query('ROLLBACK');
                throw error;

            } finally {
                client.release();
            }
        }

    } finally {

        try {

            // Revoke authentication session
            if (token) {

                const response = await fetch(
                    `${BASE_URL}/auth/logout`,
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${token}`
                        }
                    }
                );

                if (!response.ok) {
                    throw new Error('Logout failed');
                }
            }

        } finally {
            await pool.end();
        }
    }
});
