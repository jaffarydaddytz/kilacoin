
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { pool } from '../../../src/config/database.js';

const BASE_URL = 'http://localhost:3000/api/v1';

const accountId = randomUUID();
const categoryId = randomUUID();
const requestId = randomUUID();

let userId;
let token;
let paydayId;
let created = false;

const payload = {
    category_id: categoryId,
    receiving_account_id: accountId,
    amount: '1500000',
    description: 'Temporary salary test'
};

before(async () => {

    if (process.env.NODE_ENV !== 'development') {
        throw new Error('Development environment required');
    }

    const login = await fetch(BASE_URL + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: process.env.TEST_USER_EMAIL,
            password: process.env.TEST_USER_PASSWORD
        })
    });

    const result = await login.json();

    if (!login.ok || !result.data?.token || !result.data?.user?.id) {
        throw new Error('Test login failed');
    }

    userId = result.data.user.id;
    token = result.data.token;

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        const db = await client.query(
            'SELECT current_database() AS name'
        );

        if (db.rows[0].name !== 'kilacoin') {
            throw new Error('Unexpected database');
        }

        await client.query(
            `INSERT INTO accounts (
                id, user_id, name,
                money_type_id, opening_balance
            )
            VALUES ($1, $2, $3, 2, 500000)`,
            [accountId, userId, 'Payday test ' + accountId]
        );

        await client.query(
            `INSERT INTO categories (
                id, user_id, name, category_type
            )
            VALUES ($1, $2, $3, 'INCOME')`,
            [categoryId, userId, 'Salary test ' + categoryId]
        );

        await client.query('COMMIT');

        created = true;

    } catch (error) {

        await client.query('ROLLBACK');
        throw error;

    } finally {
        client.release();
    }
});

// Reusable API request
async function request(
    endpoint,
    method = 'GET',
    data,
    key = randomUUID(),
    authenticated = true
) {

    const headers = {
        'Content-Type': 'application/json',
        'Idempotency-Key': key
    };

    if (authenticated) {
        headers.Authorization = 'Bearer ' + token;
    }

    const response = await fetch(BASE_URL + endpoint, {
        method,
        headers,
        body: data === undefined
            ? undefined
            : JSON.stringify(data)
    });

    const body = await response.text();

    if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(
            'HTTP ' + response.status + ': ' + body.slice(0, 200)
        );
    }

    return {
        status: response.status,
        result: JSON.parse(body)
    };
}

function verify(response, expected) {

    if (response.status !== expected) {
        throw new Error(
            'Expected HTTP ' + expected +
            ', received ' + response.status +
            ': ' + response.result.message
        );
    }
}

test('Retrieve income categories', async () => {

    const response = await request('/paydays/categories');

    verify(response, 200);

    if (!response.result.data.some(item => item.id === categoryId)) {
        throw new Error('Income category missing');
    }
});

test('Record completed Payday', async () => {

    const response = await request(
        '/paydays',
        'POST',
        payload,
        requestId
    );

    verify(response, 201);

    const payday = response.result.data;

    if (
        !payday.id ||
        !payday.transaction_id ||
        payday.received_amount !== '1500000.0000' ||
        payday.unallocated_amount !== '1500000.0000' ||
        payday.allocated_amount !== '0.0000'
    ) {
        throw new Error('Incorrect Payday information');
    }

    paydayId = payday.id;

    console.table(payday);
});

test('Verify receiving account credited', async () => {

    const result = await pool.query(
        `SELECT current_balance
         FROM v_account_balances
         WHERE user_id = $1 AND account_id = $2`,
        [userId, accountId]
    );

    if (result.rows[0]?.current_balance !== '2000000.0000') {
        throw new Error('Incorrect receiving account balance');
    }
});

test('Verify no automatic allocations', async () => {

    const result = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM payday_allocations
         WHERE user_id = $1 AND income_receipt_id = $2`,
        [userId, paydayId]
    );

    if (!paydayId || result.rows[0].total !== 0) {
        throw new Error('Unexpected Payday allocations');
    }
});

test('Reject duplicate Payday submission', async () => {

    const response = await request(
        '/paydays',
        'POST',
        payload,
        requestId
    );

    verify(response, 409);

    const balance = await pool.query(
        `SELECT current_balance
         FROM v_account_balances
         WHERE user_id = $1 AND account_id = $2`,
        [userId, accountId]
    );

    if (balance.rows[0]?.current_balance !== '2000000.0000') {
        throw new Error('Duplicate credit detected');
    }
});

test('Retrieve completed Paydays', async () => {

    const response = await request('/paydays');

    verify(response, 200);

    if (!response.result.data.some(item => item.id === paydayId)) {
        throw new Error('Created Payday missing');
    }
});

test('Retrieve individual Payday', async () => {

    const response = await request('/paydays/' + paydayId);

    verify(response, 200);

    if (
        response.result.data.id !== paydayId ||
        response.result.data.unallocated_amount !== '1500000.0000'
    ) {
        throw new Error('Incorrect Payday details');
    }
});

test('Reject zero Payday amount', async () => {

    const response = await request(
        '/paydays',
        'POST',
        { ...payload, amount: '0' }
    );

    verify(response, 400);
});

test('Reject negative Payday amount', async () => {

    const response = await request(
        '/paydays',
        'POST',
        { ...payload, amount: '-50000' }
    );

    verify(response, 400);
});

test('Reject nonexistent receiving account', async () => {

    const response = await request(
        '/paydays',
        'POST',
        { ...payload, receiving_account_id: randomUUID() }
    );

    verify(response, 404);
});

test('Reject nonexistent income category', async () => {

    const response = await request(
        '/paydays',
        'POST',
        { ...payload, category_id: randomUUID() }
    );

    verify(response, 400);
});

test('Reject unauthenticated Payday creation', async () => {

    const response = await request(
        '/paydays',
        'POST',
        payload,
        randomUUID(),
        false
    );

    verify(response, 401);
});

test('Verify Payday audit history', async () => {

    const result = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM audit_logs
         WHERE user_id = $1
         AND entity_id = $2
         AND entity_type = 'PAYDAY'
         AND action = 'PAYDAY_CREATED'`,
        [userId, paydayId]
    );

    if (result.rows[0].total !== 1) {
        throw new Error('Incorrect Payday audit history');
    }
});

// Remove only generated test records
after(async () => {

    try {

        if (created) {

            const client = await pool.connect();

            try {

                await client.query('BEGIN');

                const records = await client.query(
                    `SELECT ir.id, ir.transaction_id
                     FROM income_receipts ir
                     JOIN transactions t
                        ON t.id = ir.transaction_id
                        AND t.user_id = ir.user_id
                     WHERE ir.user_id = $1
                     AND ir.receiving_account_id = $2
                     AND t.category_id = $3`,
                    [userId, accountId, categoryId]
                );

                for (const record of records.rows) {

                    await client.query(
                        `DELETE FROM audit_logs
                         WHERE user_id = $1
                         AND entity_type = 'PAYDAY'
                         AND entity_id = $2`,
                        [userId, record.id]
                    );

                    await client.query(
                        `DELETE FROM income_receipts
                         WHERE user_id = $1 AND id = $2`,
                        [userId, record.id]
                    );

                    await client.query(
                        `DELETE FROM transaction_entries
                         WHERE user_id = $1
                         AND transaction_id = $2
                         AND account_id = $3`,
                        [userId, record.transaction_id, accountId]
                    );

                    await client.query(
                        `DELETE FROM transactions
                         WHERE user_id = $1 AND id = $2`,
                        [userId, record.transaction_id]
                    );
                }

                await client.query(
                    'DELETE FROM categories WHERE user_id = $1 AND id = $2',
                    [userId, categoryId]
                );

                await client.query(
                    'DELETE FROM accounts WHERE user_id = $1 AND id = $2',
                    [userId, accountId]
                );

                await client.query('COMMIT');

                console.log('Temporary Payday records removed.');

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
                const logout = await fetch(BASE_URL + '/auth/logout', {
                    method: 'POST',
                    headers: {
                        Authorization: 'Bearer ' + token
                    }
                });

                if (!logout.ok) {
                    throw new Error('Logout failed');
                }
            }

        } finally {
            await pool.end();
        }
    }
});
