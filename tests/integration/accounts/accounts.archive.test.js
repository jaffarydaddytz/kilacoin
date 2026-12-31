import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { pool } from '../../../src/config/database.js';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;
let userId;
let fixturesCreated = false;

// Temporary test identifiers
const testId = randomUUID();
const accountId = randomUUID();
const positiveAccountId = randomUUID();
const negativeAccountId = randomUUID();
const binderAccountId = randomUUID();
const goalAccountId = randomUUID();
const otherAccountId = randomUUID();
const otherUserId = randomUUID();
const binderId = randomUUID();
const goalId = randomUUID();

const accountIds = [
    accountId,
    positiveAccountId,
    negativeAccountId,
    binderAccountId,
    goalAccountId,
    otherAccountId
];

// Authenticate and prepare temporary records
before(async () => {

    if (process.env.NODE_ENV !== 'development') {
        throw new Error('Development environment required');
    }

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
        const db = await client.query(
            'SELECT current_database() AS name'
        );

        if (db.rows[0].name !== 'kilacoin') {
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

        // Prepare temporary accounts
        const accounts = [
            [accountId, userId, 'Zero Balance', '0'],
            [positiveAccountId, userId, 'Positive Balance', '500000'],
            [negativeAccountId, userId, 'Negative Balance', '-5000'],
            [binderAccountId, userId, 'Binder Account', '0'],
            [goalAccountId, userId, 'Goal Account', '0'],
            [otherAccountId, otherUserId, 'Private Account', '0']
        ];

        for (const [id, owner, name, balance] of accounts) {

            await client.query(
                `INSERT INTO accounts (
                    id,
                    user_id,
                    money_type_id,
                    name,
                    opening_balance
                )
                VALUES ($1, $2, 1, $3, $4)`,
                [id, owner, `${name} ${testId}`, balance]
            );
        }

        // Create active Money Binder dependency
        await client.query(
            `INSERT INTO money_binders (
                id, user_id, account_id, name
            )
            VALUES ($1, $2, $3, $4)`,
            [
                binderId,
                userId,
                binderAccountId,
                `Test Binder ${testId}`
            ]
        );

        // Create active savings goal dependency
        await client.query(
            `INSERT INTO goals (
                id,
                user_id,
                name,
                target_amount,
                linked_account_id
            )
            VALUES ($1, $2, $3, $4, $5)`,
            [
                goalId,
                userId,
                `Test Goal ${testId}`,
                '1000000',
                goalAccountId
            ]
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

// Reusable archive and restore request
const changeStatus = async (id, action, authenticated = true) => {

    const headers = {};

    if (authenticated) {
        headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(
        `${BASE_URL}/accounts/${id}/${action}`,
        {
            method: 'PATCH',
            headers
        }
    );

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

// Verify HTTP response
const checkStatus = (response, expected) => {

    if (response.status !== expected) {
        throw new Error(
            `Expected HTTP ${expected}, received ${response.status}: ${response.result.message}`
        );
    }
};

// Retrieve account status directly from database
const getAccountStatus = async (id) => {

    const result = await pool.query(
        `SELECT status, archived_at
         FROM accounts
         WHERE id = $1`,
        [id]
    );

    return result.rows[0];
};

// 1. Archive account
test('Archive zero-balance account', async () => {

    const response = await changeStatus(accountId, 'archive');

    checkStatus(response, 200);

    const account = await getAccountStatus(accountId);

    if (account.status !== 'ARCHIVED' || !account.archived_at) {
        throw new Error('Account was not archived correctly');
    }

    console.table(response.result.data);
});

// 2. Prevent repeated archiving
test('Reject repeated archiving', async () => {

    const response = await changeStatus(accountId, 'archive');

    checkStatus(response, 409);
});

// 3. Verify archived account is excluded from active accounts
test('Exclude archived account from active listing', async () => {

    const response = await fetch(`${BASE_URL}/accounts`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const result = await response.json();

    if (!response.ok || !Array.isArray(result.data?.accounts)) {
        throw new Error('Failed to retrieve active accounts');
    }

    if (result.data.accounts.some(account => account.id === accountId)) {
        throw new Error('Archived account appeared in active listing');
    }
});

// 4. Verify archive audit history
test('Verify account archive audit history', async () => {

    const result = await pool.query(
        `SELECT action, previous_data, new_data
         FROM audit_logs
         WHERE user_id = $1
         AND entity_id = $2
         AND entity_type = 'ACCOUNT'
         AND action = 'ACCOUNT_ARCHIVED'`,
        [userId, accountId]
    );

    if (result.rows.length !== 1) {
        throw new Error('Expected exactly one archive audit record');
    }

    const record = result.rows[0];

    if (
        record.previous_data.status !== 'ACTIVE' ||
        record.new_data.status !== 'ARCHIVED'
    ) {
        throw new Error('Incorrect archive audit history');
    }
});

// 5. Restore archived account
test('Restore archived account', async () => {

    const response = await changeStatus(accountId, 'restore');

    checkStatus(response, 200);

    const account = await getAccountStatus(accountId);

    if (account.status !== 'ACTIVE' || account.archived_at !== null) {
        throw new Error('Account was not restored correctly');
    }

    console.table(response.result.data);
});

// 6. Reject restoration of active account
test('Reject restoration of active account', async () => {

    const response = await changeStatus(accountId, 'restore');

    checkStatus(response, 409);
});

// 7. Verify restoration audit history
test('Verify account restoration audit history', async () => {

    const result = await pool.query(
        `SELECT action, previous_data, new_data
         FROM audit_logs
         WHERE user_id = $1
         AND entity_id = $2
         AND entity_type = 'ACCOUNT'
         ORDER BY created_at`,
        [userId, accountId]
    );

    if (result.rows.length !== 2) {
        throw new Error('Expected archive and restore history');
    }

    const restored = result.rows.find(
        row => row.action === 'ACCOUNT_RESTORED'
    );

    if (
        !restored ||
        restored.previous_data.status !== 'ARCHIVED' ||
        restored.new_data.status !== 'ACTIVE' ||
        !restored.previous_data.archived_at ||
        restored.new_data.archived_at !== null
    ) {
        throw new Error('Incorrect restoration audit history');
    }

    console.table(result.rows);
});

// 8. Protect positive balances
test('Reject archiving positive balance', async () => {

    const response = await changeStatus(
        positiveAccountId,
        'archive'
    );

    checkStatus(response, 409);

    const account = await getAccountStatus(positiveAccountId);

    if (account.status !== 'ACTIVE') {
        throw new Error('Positive balance account was archived');
    }
});

// 9. Protect negative balances
test('Reject archiving negative balance', async () => {

    const response = await changeStatus(
        negativeAccountId,
        'archive'
    );

    checkStatus(response, 409);

    const account = await getAccountStatus(negativeAccountId);

    if (account.status !== 'ACTIVE') {
        throw new Error('Negative balance account was archived');
    }
});

// 10. Protect active Money Binder
test('Prevent archiving account linked to Money Binder', async () => {

    const response = await changeStatus(
        binderAccountId,
        'archive'
    );

    checkStatus(response, 409);

    if (!response.result.dependencies?.includes('MONEY_BINDER')) {
        throw new Error('Money Binder dependency not reported');
    }
});

// 11. Protect active savings goal
test('Prevent archiving account linked to savings goal', async () => {

    const response = await changeStatus(
        goalAccountId,
        'archive'
    );

    checkStatus(response, 409);

    if (!response.result.dependencies?.includes('SAVINGS_GOAL')) {
        throw new Error('Savings goal dependency not reported');
    }
});

// 12. Reject nonexistent account
test('Reject archiving nonexistent account', async () => {

    const response = await changeStatus(randomUUID(), 'archive');

    checkStatus(response, 404);
});

// 13. Reject malformed account ID
test('Reject invalid account UUID', async () => {

    const response = await changeStatus('invalid-id', 'archive');

    checkStatus(response, 400);
});

// 14. Protect another user's account
test('Prevent cross-user account archiving', async () => {

    const response = await changeStatus(otherAccountId, 'archive');

    checkStatus(response, 404);

    const account = await getAccountStatus(otherAccountId);

    if (account.status !== 'ACTIVE') {
        throw new Error('Another user account was archived');
    }
});

// 15. Reject unauthenticated archiving
test('Reject account archiving without token', async () => {

    const response = await changeStatus(accountId, 'archive', false);

    checkStatus(response, 401);
});

// 16. Reject unauthenticated restoration
test('Reject account restoration without token', async () => {

    const response = await changeStatus(accountId, 'restore', false);

    checkStatus(response, 401);
});

// Remove temporary test records
after(async () => {

    try {

        if (fixturesCreated) {

            const client = await pool.connect();

            try {

                await client.query('BEGIN');

                // Remove generated audit records
                await client.query(
                    `DELETE FROM audit_logs
                     WHERE entity_type = 'ACCOUNT'
                     AND entity_id = ANY($1::uuid[])
                     AND user_id = ANY($2::uuid[])`,
                    [accountIds, [userId, otherUserId]]
                );

                // Remove temporary savings goal
                await client.query(
                    'DELETE FROM goals WHERE id = $1 AND user_id = $2',
                    [goalId, userId]
                );

                // Remove temporary Money Binder
                await client.query(
                    `DELETE FROM money_binders
                     WHERE id = $1 AND user_id = $2`,
                    [binderId, userId]
                );

                // Remove temporary accounts
                await client.query(
                    `DELETE FROM accounts
                     WHERE id = ANY($1::uuid[])
                     AND user_id = ANY($2::uuid[])`,
                    [accountIds, [userId, otherUserId]]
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

            // Revoke test authentication session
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
