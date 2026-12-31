import 'dotenv/config';
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000/api/v1';
const run = randomUUID();

let token;
let userId;
let sourceId;
let archivedSourceId;
let incomeId;
let secondId;
let foreignIncomeId;
let otherUserId;
let otherSourceId;
let otherIncomeId;
let initialLedgerCount;

async function api(method, path, body, expected, authenticated = true) {

    const headers = {
        'Content-Type': 'application/json'
    };

    if (authenticated) {
        headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(base + path, {
        method,
        headers,
        body: body === undefined
            ? undefined
            : JSON.stringify(body)
    });

    const text = await response.text();

    if (response.status !== expected) {
        throw new Error(
            `${method} ${path}: expected ${expected}, received ${response.status}: ${text.slice(0,200)}`
        );
    }

    return JSON.parse(text).data;
}

function income(extra = {}) {
    return {
        income_source_id: sourceId,
        expected_amount: '1500000',
        expected_date: '2027-01-31',
        currency: 'TZS',
        confidence: 'CONFIRMED',
        description: 'Expected salary',
        ...extra
    };
}

async function ledgerCount() {

    const result = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM transaction_entries
         WHERE user_id=$1`,
        [userId]
    );

    return result.rows[0].total;
}

before(async () => {

    const login = await api('POST','/auth/login',{
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD
    },200,false);

    token = login.token;

    const user = await pool.query(
        `SELECT id FROM users WHERE LOWER(email)=LOWER($1)`,
        [process.env.TEST_USER_EMAIL]
    );

    userId = user.rows[0]?.id;

    if (!userId || !token) {
        throw new Error('Test authentication failed');
    }

    initialLedgerCount = await ledgerCount();

    const sources = await pool.query(
        `INSERT INTO income_sources (
            user_id,name,status
         )
         VALUES
            ($1,$2,'ACTIVE'),
            ($1,$3,'ARCHIVED')
         RETURNING id,status`,
        [userId,`Salary ${run}`,`Archived ${run}`]
    );

    sourceId = sources.rows.find(s => s.status === 'ACTIVE').id;

    archivedSourceId = sources.rows.find(
        s => s.status === 'ARCHIVED'
    ).id;

    const other = await pool.query(
        `INSERT INTO users (
            first_name,last_name,email,password_hash,status
         )
         VALUES ('Test','Owner',$1,$2,'INACTIVE')
         RETURNING id`,
        [`${run}@example.invalid`,randomUUID()]
    );

    otherUserId = other.rows[0].id;

    const otherSource = await pool.query(
        `INSERT INTO income_sources (user_id,name)
         VALUES ($1,$2) RETURNING id`,
        [otherUserId,`Private ${run}`]
    );

    otherSourceId = otherSource.rows[0].id;

    const otherIncome = await pool.query(
        `INSERT INTO expected_incomes (
            user_id,income_source_id,expected_amount,expected_date
         )
         VALUES ($1,$2,10000,CURRENT_DATE)
         RETURNING id`,
        [otherUserId,otherSourceId]
    );

    otherIncomeId = otherIncome.rows[0].id;
});

test('Create expected salary', async () => {

    const data = await api('POST','/expected-incomes',income(),201);

    incomeId = data.id;

    if (
        data.status !== 'EXPECTED' ||
        Number(data.expected_amount) !== 1500000 ||
        data.expected_date !== '2027-01-31'
    ) {
        throw new Error('Incorrect expected income');
    }

    console.table(data);
});

test('Create another expected income from same source', async () => {

    const data = await api('POST','/expected-incomes',income({
        expected_amount: '500000',
        expected_date: '2027-02-28',
        confidence: 'LIKELY'
    }),201);

    secondId = data.id;
});

test('Create expected income in another currency', async () => {

    const data = await api('POST','/expected-incomes',income({
        expected_amount: '100',
        currency: 'usd',
        confidence: 'UNCERTAIN'
    }),201);

    foreignIncomeId = data.id;

    if (data.currency !== 'USD') {
        throw new Error('Currency normalization failed');
    }
});

test('Reject negative amount', async () => {
    await api('POST','/expected-incomes',income({
        expected_amount: '-1000'
    }),400);
});

test('Reject zero amount', async () => {
    await api('POST','/expected-incomes',income({
        expected_amount: '0'
    }),400);
});

test('Reject excess decimal precision', async () => {
    await api('POST','/expected-incomes',income({
        expected_amount: '100.00001'
    }),400);
});

test('Reject invalid calendar date', async () => {
    await api('POST','/expected-incomes',income({
        expected_date: '2027-02-30'
    }),400);
});

test('Reject invalid confidence level', async () => {
    await api('POST','/expected-incomes',income({
        confidence: 'UNKNOWN'
    }),400);
});

test('Reject invalid currency', async () => {
    await api('POST','/expected-incomes',income({
        currency: 'TZSH'
    }),400);
});

test('Reject nonexistent income source', async () => {
    await api('POST','/expected-incomes',income({
        income_source_id: randomUUID()
    }),400);
});

test('Reject archived income source', async () => {
    await api('POST','/expected-incomes',income({
        income_source_id: archivedSourceId
    }),400);
});

test('Reject another user income source', async () => {
    await api('POST','/expected-incomes',income({
        income_source_id: otherSourceId
    }),400);
});

test('Reject unauthorized status manipulation', async () => {
    await api('POST','/expected-incomes',income({
        status: 'RECEIVED'
    }),400);
});

test('Retrieve expected incomes by source', async () => {

    const rows = await api(
        'GET',
        `/expected-incomes?income_source_id=${sourceId}`,
        undefined,200
    );

    if (rows.length !== 3) {
        throw new Error('Expected three income records');
    }
});

test('Retrieve individual income and progress', async () => {

    const data = await api(
        'GET',`/expected-incomes/${incomeId}`,undefined,200
    );

    if (
        Number(data.received_amount) !== 0 ||
        Number(data.remaining_expected_amount) !== 1500000
    ) {
        throw new Error('Incorrect receipt progress');
    }
});

test('Filter income by date range', async () => {

    const rows = await api(
        'GET',
        `/expected-incomes?income_source_id=${sourceId}&from=2027-02-01&to=2027-02-28`,
        undefined,200
    );

    if (rows.length !== 1 || rows[0].id !== secondId) {
        throw new Error('Date filtering failed');
    }
});

test('Filter income by confidence', async () => {

    const rows = await api(
        'GET',
        `/expected-incomes?income_source_id=${sourceId}&confidence=CONFIRMED`,
        undefined,200
    );

    if (rows.length !== 1 || rows[0].id !== incomeId) {
        throw new Error('Confidence filtering failed');
    }
});

test('Verify expected income summary by currency', async () => {

    const rows = await api(
        'GET',
        `/expected-incomes/summary?income_source_id=${sourceId}`,
        undefined,200
    );

    const tzs = rows.find(row => row.currency === 'TZS');
    const usd = rows.find(row => row.currency === 'USD');

    console.table(rows);

    if (
        Number(tzs?.total_expected) !== 2000000 ||
        Number(usd?.total_expected) !== 100 ||
        Number(tzs?.total_remaining) !== 2000000
    ) {
        throw new Error('Invalid expected income summary');
    }
});

test('Reject invalid date range', async () => {
    await api(
        'GET',
        '/expected-incomes?from=2027-03-01&to=2027-01-01',
        undefined,400
    );
});

test('Reject invalid pagination', async () => {
    await api('GET','/expected-incomes?limit=500',undefined,400);
});

test('Update expected income', async () => {

    const data = await api(
        'PATCH',`/expected-incomes/${incomeId}`,
        {
            expected_amount: '1600000',
            description: 'Adjusted salary expectation'
        },200
    );

    if (Number(data.expected_amount) !== 1600000) {
        throw new Error('Expected amount update failed');
    }
});

test('Reject empty update', async () => {
    await api('PATCH',`/expected-incomes/${incomeId}`,{},400);
});

test('Reject invalid expected income ID', async () => {
    await api('GET','/expected-incomes/invalid',undefined,400);
});

test('Prevent cross-user retrieval', async () => {
    await api(
        'GET',`/expected-incomes/${otherIncomeId}`,undefined,404
    );
});

test('Prevent cross-user update', async () => {
    await api(
        'PATCH',`/expected-incomes/${otherIncomeId}`,
        { expected_amount: '5000' },404
    );
});

test('Prevent cross-user cancellation', async () => {
    await api(
        'PATCH',`/expected-incomes/${otherIncomeId}/cancel`,{},404
    );
});

test('Cancel expected income', async () => {

    const data = await api(
        'PATCH',`/expected-incomes/${secondId}/cancel`,{},200
    );

    if (data.status !== 'CANCELLED') {
        throw new Error('Cancellation failed');
    }
});

test('Reject duplicate cancellation', async () => {
    await api(
        'PATCH',`/expected-incomes/${secondId}/cancel`,{},409
    );
});

test('Reject editing cancelled income', async () => {
    await api(
        'PATCH',`/expected-incomes/${secondId}`,
        { expected_amount: '1000' },409
    );
});

test('Exclude cancelled income from summary', async () => {

    const rows = await api(
        'GET',
        `/expected-incomes/summary?income_source_id=${sourceId}`,
        undefined,200
    );

    const tzs = rows.find(row => row.currency === 'TZS');

    if (Number(tzs?.total_expected) !== 1600000) {
        throw new Error('Cancelled income included in summary');
    }
});

test('Verify financial ledger remains unchanged', async () => {

    const finalCount = await ledgerCount();

    if (finalCount !== initialLedgerCount) {
        throw new Error('Expected income created financial movements');
    }
});

test('Reject unauthenticated access', async () => {
    await api('GET','/expected-incomes',undefined,401,false);
});

test('Verify audit history', async () => {

    const result = await pool.query(
        `SELECT action
         FROM audit_logs
         WHERE user_id=$1
           AND entity_type='EXPECTED_INCOME'
           AND entity_id=ANY($2::uuid[])`,
        [userId,[incomeId,secondId,foreignIncomeId]]
    );

    const actions = result.rows.map(row => row.action);

    if (
        !actions.includes('CREATE') ||
        !actions.includes('UPDATE') ||
        !actions.includes('CANCEL')
    ) {
        throw new Error('Incomplete expected income audit history');
    }
});

after(async () => {

    try {
        const client = await pool.connect();

        try {
            await client.query('BEGIN');

            const sourceIds = [
                sourceId, archivedSourceId
            ].filter(Boolean);

            await client.query(
                `DELETE FROM audit_logs
                 WHERE user_id=$1
                   AND entity_type='EXPECTED_INCOME'
                   AND entity_id IN (
                       SELECT id FROM expected_incomes
                       WHERE user_id=$1
                         AND income_source_id=ANY($2::uuid[])
                   )`,
                [userId,sourceIds]
            );

            await client.query(
                `DELETE FROM expected_incomes
                 WHERE user_id=$1
                   AND income_source_id=ANY($2::uuid[])`,
                [userId,sourceIds]
            );

            await client.query(
                `DELETE FROM income_sources
                 WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                [userId,sourceIds]
            );

            await client.query(
                `DELETE FROM expected_incomes
                 WHERE user_id=$1 AND id=$2`,
                [otherUserId,otherIncomeId]
            );

            await client.query(
                `DELETE FROM income_sources
                 WHERE user_id=$1 AND id=$2`,
                [otherUserId,otherSourceId]
            );

            await client.query(
                `DELETE FROM users
                 WHERE id=$1 AND email=$2`,
                [otherUserId,`${run}@example.invalid`]
            );

            await client.query('COMMIT');

            console.log('Temporary expected income records removed.');

        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }

    } finally {
        try {
            if (token) {
                await fetch(`${base}/auth/logout`, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                });
            }
        } finally {
            await pool.end();
        }
    }
});
