import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { pool } from '../../../src/config/database.js';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;
let accountId;
let userId;

const otherUserId = randomUUID();
const otherAccountId = randomUUID();

let fixtureCreated = false;

// Authenticate and prepare test records
before(async () => {

    // Login existing test user
    const loginResponse = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: process.env.TEST_USER_EMAIL,
            password: process.env.TEST_USER_PASSWORD
        })
    });

    const loginResult = await loginResponse.json();

    if (
        loginResponse.status !== 200 ||
        !loginResult.data?.token ||
        !loginResult.data?.user?.id
    ) {
        throw new Error(`Login failed: ${loginResult.message}`);
    }

    token = loginResult.data.token;
    userId = loginResult.data.user.id;

    // Retrieve an existing account belonging to the test user
    const account = await pool.query(
        `SELECT id
         FROM accounts
         WHERE user_id = $1
         AND status = 'ACTIVE'
         LIMIT 1`,
        [userId]
    );

    if (!account.rows.length) {
        throw new Error('No existing test account found');
    }

    accountId = account.rows[0].id;

    // Create temporary records for ownership testing
    if (process.env.NODE_ENV !== 'development') {
        throw new Error('This test requires a development database');
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Create temporary user
        await client.query(
            `INSERT INTO users (
                id,
                first_name,
                last_name,
                email,
                password_hash,
                status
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

        // Create an account belonging to the temporary user
        await client.query(
            `INSERT INTO accounts (
                id,
                user_id,
                money_type_id,
                name,
                opening_balance
            )
            VALUES ($1, $2, $3, $4, $5)`,
            [
                otherAccountId,
                otherUserId,
                1,
                'Private test account',
                '100000'
            ]
        );

        await client.query('COMMIT');
        fixtureCreated = true;

    } catch (error) {
        await client.query('ROLLBACK');
        throw error;

    } finally {
        client.release();
    }
});

// Reusable account retrieval request
const retrieveAccount = async (id) => {

    const response = await fetch(`${BASE_URL}/accounts/${id}`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const result = await response.json();

    return { response, result };
};

// 1. Retrieve existing financial account
test('Retrieve individual financial account', async () => {

    const { response, result } = await retrieveAccount(accountId);

    if (response.status !== 200) {
        throw new Error(`Account retrieval failed: ${result.message}`);
    }

    if (result.status !== 'success') {
        throw new Error('Unexpected response status');
    }

    if (result.data?.id !== accountId) {
        throw new Error('Incorrect account returned');
    }

    if (result.data.current_balance == null) {
        throw new Error('Current balance missing');
    }

    console.table({
        id: result.data.id,
        name: result.data.name,
        money_type: result.data.money_type_name,
        purpose: result.data.account_purpose_name,
        currency: result.data.currency,
        opening_balance: result.data.opening_balance,
        current_balance: result.data.current_balance,
        status: result.data.status
    });
});

// 2. Reject invalid UUID
test('Reject invalid account UUID', async () => {

    const { response } = await retrieveAccount('invalid-id');

    if (response.status !== 400) {
        throw new Error(`Expected HTTP 400, received ${response.status}`);
    }
});

// 3. Reject nonexistent account
test('Reject nonexistent account', async () => {

    const { response, result } = await retrieveAccount(randomUUID());

    if (response.status !== 404) {
        throw new Error(`Expected HTTP 404, received ${response.status}`);
    }

    if (result.message !== 'Account not found') {
        throw new Error('Unexpected error message');
    }
});

// 4. Reject unauthenticated request
test('Reject account retrieval without token', async () => {

    const response = await fetch(`${BASE_URL}/accounts/${accountId}`);

    if (response.status !== 401) {
        throw new Error(`Expected HTTP 401, received ${response.status}`);
    }
});

// 5. Prevent access to another user's account
test('Prevent cross-user account access', async () => {

    const { response, result } = await retrieveAccount(otherAccountId);

    if (response.status !== 404) {
        throw new Error(
            `Ownership protection failed. Received ${response.status}`
        );
    }

    if (result.message !== 'Account not found') {
        throw new Error('Account existence may be exposed');
    }

    if (result.data != null) {
        throw new Error('Private account information exposed');
    }
});

// Remove temporary test records and revoke session
after(async () => {

    try {

        if (fixtureCreated) {

            const client = await pool.connect();

            try {
                await client.query('BEGIN');

                await client.query(
                    `DELETE FROM accounts
                     WHERE id = $1 AND user_id = $2`,
                    [otherAccountId, otherUserId]
                );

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
            if (token) {

                const response = await fetch(`${BASE_URL}/auth/logout`, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                });

                if (!response.ok) {
                    throw new Error('Logout failed');
                }
            }
        } finally {
            await pool.end();
        }
    }
});
