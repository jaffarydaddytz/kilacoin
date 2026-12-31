
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { pool } from '../../../src/config/database.js';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;
let userId;
let created = false;

const accountId = randomUUID();
const archivedId = randomUUID();

const transactionIds = [
    randomUUID(),
    randomUUID(),
    randomUUID()
];

// Prepare temporary accounts and financial movements
before(async () => {

    if (process.env.NODE_ENV !== 'development') {
        throw new Error('Development environment required');
    }

    const login = await fetch(BASE_URL + '/auth/login', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: process.env.TEST_USER_EMAIL,
            password: process.env.TEST_USER_PASSWORD
        })
    });

    const result = await login.json();

    if (!login.ok || !result.data?.token || !result.data?.user?.id) {
        throw new Error('Test login failed');
    }

    token = result.data.token;
    userId = result.data.user.id;

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        const db = await client.query(
            'SELECT current_database() AS name'
        );

        if (db.rows[0].name !== 'kilacoin') {
            throw new Error('Unexpected database');
        }

        // Create account with opening balance
        await client.query(
            `INSERT INTO accounts (
                id, user_id, name, money_type_id,
                opening_balance, opening_balance_date
            )
            VALUES ($1, $2, $3, 1, 500000, '2026-12-01')`,
            [accountId, userId, 'History ' + accountId]
        );

        // Create archived account
        await client.query(
            `INSERT INTO accounts (
                id, user_id, name, money_type_id,
                status, archived_at
            )
            VALUES ($1, $2, $3, 1, 'ARCHIVED', NOW())`,
            [archivedId, userId, 'Archived ' + archivedId]
        );

        // Prepare account movements
        const movements = [
            ['800000', '800000', '2026-12-05', 'Money received'],
            ['300000', '-300000', '2026-12-06', 'Rent'],
            ['2000', '-2000', '2026-12-07', 'Transport']
        ];

        for (let i = 0; i < movements.length; i++) {

            const [amount, signedAmount, date, description] =
                movements[i];

            await client.query(
                `INSERT INTO transactions (
                    id,
                    user_id,
                    transaction_type,
                    amount,
                    transaction_date,
                    description,
                    status
                )
                VALUES (
                    $1, $2, 'ADJUSTMENT',
                    $3, $4, $5, 'POSTED'
                )`,
                [
                    transactionIds[i],
                    userId,
                    amount,
                    date,
                    description
                ]
            );

            await client.query(
                `INSERT INTO transaction_entries (
                    user_id,
                    transaction_id,
                    account_id,
                    signed_amount,
                    currency
                )
                VALUES ($1, $2, $3, $4, 'TZS')`,
                [
                    userId,
                    transactionIds[i],
                    accountId,
                    signedAmount
                ]
            );
        }

        await client.query('COMMIT');

        created = true;

        console.log('Temporary financial records created.');

    } catch (error) {

        await client.query('ROLLBACK');
        throw error;

    } finally {
        client.release();
    }
});

// Reusable API request
async function request(endpoint, authenticated = true) {

    const response = await fetch(BASE_URL + endpoint, {
        headers: authenticated
            ? { Authorization: 'Bearer ' + token }
            : {}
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

// Verify HTTP status
function verify(response, expected) {

    if (response.status !== expected) {
        throw new Error(
            'Expected ' + expected +
            ', received ' + response.status +
            ': ' + response.result.message
        );
    }
}

const historyPath = '/accounts/' + accountId + '/history';

// 1. Retrieve archived accounts
test('Retrieve archived accounts', async () => {

    const response = await request('/accounts?status=ARCHIVED');

    verify(response, 200);

    const accounts = response.result.data.accounts;

    if (!accounts.some(a => a.id === archivedId)) {
        throw new Error('Archived account missing');
    }

    if (accounts.some(a => a.status !== 'ARCHIVED')) {
        throw new Error('Active account returned');
    }
});

// 2. Verify default account listing
test('Default listing returns active accounts', async () => {

    const response = await request('/accounts');

    verify(response, 200);

    const accounts = response.result.data.accounts;

    if (!accounts.some(a => a.id === accountId)) {
        throw new Error('Active account missing');
    }

    if (accounts.some(a => a.status !== 'ACTIVE')) {
        throw new Error('Archived account returned');
    }
});

// 3. Reject invalid account status
test('Reject invalid account status', async () => {

    const response = await request('/accounts?status=UNKNOWN');

    verify(response, 400);
});

// 4. Retrieve account history
test('Retrieve account transaction history', async () => {

    const response = await request(historyPath);

    verify(response, 200);

    const history = response.result.data;

    if (history.transactions.length !== 3) {
        throw new Error('Incorrect transaction count');
    }

    if (history.account.id !== accountId) {
        throw new Error('Incorrect account returned');
    }

    console.table(
        history.transactions.map(entry => ({
            date: entry.transaction_date,
            description: entry.description,
            previous: entry.previous_balance,
            movement: entry.signed_amount,
            balance: entry.running_balance
        }))
    );
});

// 5. Verify running balances
test('Verify running balances', async () => {

    const response = await request(historyPath);

    verify(response, 200);

    const entries = response.result.data.transactions;

    const expected = [
        '998000.0000',
        '1000000.0000',
        '1300000.0000'
    ];

    for (let i = 0; i < expected.length; i++) {

        if (entries[i].running_balance !== expected[i]) {
            throw new Error('Incorrect running balance');
        }
    }
});

// 6. Verify closing balance
test('Verify final account balance', async () => {

    const response = await request(historyPath);

    verify(response, 200);

    const data = response.result.data;

    if (data.account.current_balance !== '998000.0000') {
        throw new Error('Incorrect current account balance');
    }

    if (
        data.transactions[0].running_balance !==
        data.account.current_balance
    ) {
        throw new Error('History and account balance differ');
    }
});

// 7. Verify pagination preserves running balances
test('Verify transaction history pagination', async () => {

    const response = await request(
        historyPath + '?page=2&limit=1'
    );

    verify(response, 200);

    const data = response.result.data;

    if (
        data.transactions.length !== 1 ||
        data.transactions[0].running_balance !== '1000000.0000' ||
        data.pagination.has_next_page !== true
    ) {
        throw new Error('Incorrect pagination or balance');
    }
});

// 8. Reject invalid pagination
test('Reject invalid history pagination', async () => {

    const response = await request(
        historyPath + '?page=0&limit=500'
    );

    verify(response, 400);
});

// 9. Reject nonexistent account
test('Reject nonexistent account history', async () => {

    const response = await request(
        '/accounts/' + randomUUID() + '/history'
    );

    verify(response, 404);
});

// 10. Reject invalid UUID
test('Reject invalid history account ID', async () => {

    const response = await request(
        '/accounts/invalid-id/history'
    );

    verify(response, 400);
});

// 11. Reject unauthenticated requests
test('Reject history request without authentication', async () => {

    const response = await request(historyPath, false);

    verify(response, 401);
});

// 12. Support archived account history
test('Retrieve archived account history', async () => {

    const response = await request(
        '/accounts/' + archivedId + '/history'
    );

    verify(response, 200);

    if (response.result.data.account.status !== 'ARCHIVED') {
        throw new Error('Incorrect archived account status');
    }

    if (response.result.data.transactions.length !== 0) {
        throw new Error('Unexpected transaction history');
    }
});

// Remove only generated records
after(async () => {

    try {

        if (created) {

            const client = await pool.connect();

            try {

                await client.query('BEGIN');

                await client.query(
                    `DELETE FROM transaction_entries
                     WHERE user_id = $1
                     AND transaction_id = ANY($2::uuid[])`,
                    [userId, transactionIds]
                );

                await client.query(
                    `DELETE FROM transactions
                     WHERE user_id = $1
                     AND id = ANY($2::uuid[])`,
                    [userId, transactionIds]
                );

                await client.query(
                    `DELETE FROM accounts
                     WHERE user_id = $1
                     AND id = ANY($2::uuid[])`,
                    [userId, [accountId, archivedId]]
                );

                await client.query('COMMIT');

                console.log('Temporary financial records removed.');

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

                const logout = await fetch(
                    BASE_URL + '/auth/logout',
                    {
                        method: 'POST',
                        headers: {
                            Authorization: 'Bearer ' + token
                        }
                    }
                );

                if (!logout.ok) {
                    throw new Error('Logout failed');
                }
            }

        } finally {
            await pool.end();
        }
    }
});
