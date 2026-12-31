import { test, before, after } from 'node:test';
import 'dotenv/config';
import { pool } from '../../../src/config/database.js';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;
let userId;
let accountResponse;
let accountResult;
let databaseAccounts;

// Authenticate and retrieve account information
before(async () => {

    // Login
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

    // Retrieve accounts through the API
    accountResponse = await fetch(`${BASE_URL}/accounts`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const body = await accountResponse.text();

    if (!accountResponse.headers.get('content-type')?.includes('application/json')) {
        throw new Error(
            `Expected JSON, received HTTP ${accountResponse.status}: ${body.slice(0, 200)}`
        );
    }

    accountResult = JSON.parse(body);

    // Independently calculate expected balances from database records
    const result = await pool.query(
        `SELECT
            a.id,
            a.name,
            a.currency,
            a.opening_balance
                + COALESCE(
                    SUM(te.signed_amount)
                    FILTER (WHERE t.status = 'POSTED'),
                    0
                ) AS current_balance

        FROM accounts a

        LEFT JOIN transaction_entries te
            ON te.account_id = a.id
            AND te.user_id = a.user_id

        LEFT JOIN transactions t
            ON t.id = te.transaction_id
            AND t.user_id = te.user_id

        WHERE a.user_id = $1
        AND a.status = 'ACTIVE'

        GROUP BY a.id, a.name, a.currency, a.opening_balance`,
        [userId]
    );

    databaseAccounts = result.rows;
});


// 1. Retrieve financial accounts
test('Retrieve financial accounts', () => {

    if (accountResponse.status !== 200) {
        throw new Error(
            `HTTP ${accountResponse.status}: ${accountResult.message}`
        );
    }

    if (accountResult.status !== 'success') {
        throw new Error('Account retrieval unsuccessful');
    }

    if (!Array.isArray(accountResult.data?.accounts)) {
        throw new Error('Expected accounts array');
    }

    console.table(
        accountResult.data.accounts.map(account => ({
            name: account.name,
            type: account.money_type_name,
            currency: account.currency,
            opening_balance: account.opening_balance,
            current_balance: account.current_balance
        }))
    );
});


// 2. Verify account ownership and total count
test('Verify account ownership and count', () => {

    const accounts = accountResult.data.accounts;

    if (databaseAccounts.length === 0) {
        throw new Error('No test accounts available');
    }

    if (
        accountResult.data.total_accounts !== databaseAccounts.length ||
        accounts.length !== databaseAccounts.length
    ) {
        throw new Error('Incorrect total number of accounts');
    }

    const expectedIds = new Set(
        databaseAccounts.map(account => account.id)
    );

    for (const account of accounts) {

        if (!expectedIds.delete(account.id)) {
            throw new Error('Unexpected or duplicate account returned');
        }

        if (account.status !== 'ACTIVE') {
            throw new Error('Inactive account returned');
        }
    }

    if (expectedIds.size !== 0) {
        throw new Error('Some accounts are missing');
    }
});


// 3. Verify individual account balances
test('Verify individual account balances', () => {

    for (const account of accountResult.data.accounts) {

        const expected = databaseAccounts.find(
            item => item.id === account.id
        );

        if (
            !expected ||
            account.current_balance !== expected.current_balance ||
            account.currency !== expected.currency
        ) {
            throw new Error(
                `Incorrect balance or currency for ${account.name}`
            );
        }
    }
});


// 4. Verify combined balances by currency
test('Verify total balances grouped by currency', async () => {

    const result = await pool.query(
        `SELECT
            ab.currency,
            SUM(ab.current_balance)::numeric(30,4) AS total_balance
        FROM v_account_balances ab
        INNER JOIN accounts a
            ON a.id = ab.account_id
            AND a.user_id = ab.user_id
        WHERE ab.user_id = $1
        AND a.status = 'ACTIVE'
        GROUP BY ab.currency`,
        [userId]
    );

    const totals = accountResult.data.total_balances;

    if (!Array.isArray(totals) || totals.length !== result.rows.length) {
        throw new Error('Incorrect number of currency totals');
    }

    for (const expected of result.rows) {

        const actual = totals.find(
            item => item.currency === expected.currency
        );

        if (!actual || actual.total_balance !== expected.total_balance) {
            throw new Error(
                `Incorrect total balance for ${expected.currency}`
            );
        }
    }

    console.log('ACCOUNT BALANCE SUMMARY');
    console.table(totals);
});


// 5. Reject unauthenticated requests
test('Reject account listing without token', async () => {

    const response = await fetch(`${BASE_URL}/accounts`);

    if (response.status !== 401) {
        throw new Error(
            `Expected HTTP 401, received ${response.status}`
        );
    }
});


// Logout and close database connections
after(async () => {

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
});
