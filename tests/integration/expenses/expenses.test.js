import 'dotenv/config';
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000/api/v1';
const run = randomUUID();

let token;
let userId;
let categoryId;
let cashId;
let bankId;
let mobileId;
let binderId;
let envelopeId;
let expenseId;
let incomeCategoryId;

const keys = new Set();

async function api(
    path,
    body,
    expected,
    key = randomUUID(),
    authenticated = true
) {

    const headers = {
        'Content-Type': 'application/json'
    };

    if (authenticated) {
        headers.Authorization = `Bearer ${token}`;
    }

    if (key && body !== undefined) {
        headers['Idempotency-Key'] = key;
        keys.add(key);
    }

    const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body === undefined
            ? undefined
            : JSON.stringify(body)
    });

    const text = await response.text();

    if (response.status !== expected) {
        throw new Error(
            `${path}: expected ${expected}, received ${response.status}: ${text.slice(0,200)}`
        );
    }

    return JSON.parse(text).data;
}

function expense(amount, fields = {}) {
    return {
        account_id: cashId,
        category_id: categoryId,
        amount,
        ...fields
    };
}

async function balance(accountId) {
    const result = await pool.query(
        `SELECT current_balance
         FROM v_account_balances
         WHERE user_id=$1 AND account_id=$2`,
        [userId, accountId]
    );

    return Number(result.rows[0].current_balance);
}

async function reserved() {
    const result = await pool.query(
        `SELECT reserved_balance
         FROM v_envelope_balances
         WHERE user_id=$1 AND envelope_id=$2`,
        [userId, envelopeId]
    );

    return Number(result.rows[0].reserved_balance);
}

before(async () => {

    const login = await api('/auth/login', {
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD
    }, 200, null, false);

    token = login.token;

    const identity = await pool.query(
        `SELECT id FROM users WHERE LOWER(email)=LOWER($1)`,
        [process.env.TEST_USER_EMAIL]
    );

    userId = identity.rows[0]?.id;

    if (!userId || !token) {
        throw new Error('Test login failed');
    }

    // Create isolated test categories
    const categories = await pool.query(
        `INSERT INTO categories (
            user_id, name, category_type
         )
         VALUES
            ($1,$2,'EXPENSE'),
            ($1,$3,'INCOME')
         RETURNING id, category_type`,
        [userId, `Expense ${run}`, `Income ${run}`]
    );

    categoryId = categories.rows.find(
        row => row.category_type === 'EXPENSE'
    ).id;

    incomeCategoryId = categories.rows.find(
        row => row.category_type === 'INCOME'
    ).id;

    const accounts = await pool.query(
        `INSERT INTO accounts (
            user_id, money_type_id, name, opening_balance
         )
         VALUES
            ($1,1,$2,500000),
            ($1,2,$3,300000),
            ($1,3,$4,100000)
         RETURNING id,money_type_id`,
        [
            userId,
            `Cash ${run}`,
            `Bank ${run}`,
            `Mobile ${run}`
        ]
    );

    cashId = accounts.rows.find(a => a.money_type_id === 1).id;
    bankId = accounts.rows.find(a => a.money_type_id === 2).id;
    mobileId = accounts.rows.find(a => a.money_type_id === 3).id;

    const binder = await pool.query(
        `INSERT INTO money_binders (
            user_id, account_id, name
         ) VALUES ($1,$2,$3) RETURNING id`,
        [userId, cashId, `Binder ${run}`]
    );

    binderId = binder.rows[0].id;

    const envelope = await pool.query(
        `INSERT INTO envelopes (
            user_id, money_binder_id, name
         ) VALUES ($1,$2,'Transport') RETURNING id`,
        [userId, binderId]
    );

    envelopeId = envelope.rows[0].id;

    await pool.query(
        `INSERT INTO envelope_allocations (
            user_id, envelope_id, allocation_type, amount
         ) VALUES ($1,$2,'ALLOCATE',100000)`,
        [userId, envelopeId]
    );
});

test('Retrieve expense categories', async () => {

    const rows = await api('/expenses/categories', undefined, 200);

    if (!rows.some(row => row.id === categoryId)) {
        throw new Error('Expense category missing');
    }
});

test('Record transport expense from envelope', async () => {

    const data = await api('/expenses', expense('2000', {
        envelope_id: envelopeId,
        description: 'Transport to work'
    }), 201);

    expenseId = data.id;

    if (!expenseId) throw new Error('Expense ID missing');
});

test('Verify account and envelope deductions', async () => {

    const cash = await balance(cashId);
    const envelope = await reserved();

    console.table({
        cash_balance: cash,
        envelope_balance: envelope,
        unreserved_balance: cash - envelope
    });

    if (cash !== 498000 || envelope !== 98000) {
        throw new Error('Incorrect spending balances');
    }
});

test('Record unreserved cash expense', async () => {
    await api('/expenses', expense('10000'), 201);

    if (await balance(cashId) !== 488000 || await reserved() !== 98000) {
        throw new Error('Unreserved spending calculation failed');
    }
});

test('Record bank expense', async () => {
    await api('/expenses', expense('5000', {
        account_id: bankId
    }), 201);

    if (await balance(bankId) !== 295000) {
        throw new Error('Incorrect bank balance');
    }
});

test('Record mobile money expense', async () => {
    await api('/expenses', expense('3000', {
        account_id: mobileId
    }), 201);

    if (await balance(mobileId) !== 97000) {
        throw new Error('Incorrect mobile money balance');
    }
});

test('Reject negative expense', async () => {
    await api('/expenses', expense('-5000'), 400);
});

test('Reject zero expense', async () => {
    await api('/expenses', expense('0'), 400);
});

test('Reject excessive decimal precision', async () => {
    await api('/expenses', expense('100.00001'), 400);
});

test('Reject insufficient account balance', async () => {
    await api('/expenses', expense('600000'), 409);
});

test('Protect reserved money', async () => {
    await api('/expenses', expense('400000'), 409);
});

test('Reject insufficient envelope balance', async () => {
    await api('/expenses', expense('99000', {
        envelope_id: envelopeId
    }), 409);
});

test('Reject incorrect envelope account', async () => {
    await api('/expenses', expense('1000', {
        account_id: bankId,
        envelope_id: envelopeId
    }), 400);
});

test('Reject income category', async () => {
    await api('/expenses', expense('1000', {
        category_id: incomeCategoryId
    }), 400);
});

test('Reject unknown account', async () => {
    await api('/expenses', expense('1000', {
        account_id: randomUUID()
    }), 404);
});

test('Reject missing idempotency key', async () => {
    await api('/expenses', expense('1000'), 400, null);
});

test('Prevent duplicate submissions', async () => {
    const key = randomUUID();

    await api('/expenses', expense('1000'), 201, key);
    await api('/expenses', expense('1000'), 409, key);

    if (await balance(cashId) !== 487000) {
        throw new Error('Duplicate expense detected');
    }
});

test('Retrieve expense history', async () => {
    const data = await api('/expenses?limit=100', undefined, 200);

    if (!Array.isArray(data)) {
        throw new Error('Expected expense history');
    }
});

test('Retrieve expense details', async () => {

    const data = await api(`/expenses/${expenseId}`, undefined, 200);

    if (data.id !== expenseId || Number(data.amount) !== 2000) {
        throw new Error('Incorrect expense details');
    }
});

test('Reject future expense date', async () => {
    await api('/expenses', expense('1000', {
        occurred_at: new Date(Date.now() + 86400000).toISOString()
    }), 400);
});

test('Reject unauthenticated expense', async () => {
    await api('/expenses', expense('1000'), 401, null, false);
});

test('Reject reversal without reason', async () => {
    await api(`/expenses/${expenseId}/reverse`, {}, 400);
});

test('Reverse envelope expense', async () => {

    await api(`/expenses/${expenseId}/reverse`, {
        reason: 'Incorrect transport expense'
    }, 201);

    const cash = await balance(cashId);
    const envelope = await reserved();

    console.table({
        restored_cash_balance: cash,
        restored_envelope_balance: envelope
    });

    if (cash !== 489000 || envelope !== 100000) {
        throw new Error('Expense reversal failed');
    }
});

test('Reject duplicate reversal', async () => {
    await api(`/expenses/${expenseId}/reverse`, {
        reason: 'Duplicate reversal'
    }, 409);
});

test('Preserve reversed expense history', async () => {
    const data = await api(`/expenses/${expenseId}`, undefined, 200);

    if (data.status !== 'REVERSED' || !data.reversal_id) {
        throw new Error('Reversal history missing');
    }
});

test('Prevent concurrent overspending', async () => {

    const results = await Promise.all(
        [randomUUID(), randomUUID()].map(async key => {

            keys.add(key);

            const response = await fetch(`${base}/expenses`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Idempotency-Key': key
                },
                body: JSON.stringify(
                    expense('70000', { account_id: mobileId })
                )
            });

            await response.text();

            return response.status;
        })
    );

    if (results.sort().join(',') !== '201,409') {
        throw new Error(`Unexpected concurrent results: ${results}`);
    }

    if (await balance(mobileId) !== 27000) {
        throw new Error('Concurrent spending balance incorrect');
    }
});

after(async () => {

    try {
        if (userId) {

            const client = await pool.connect();

            try {
                await client.query('BEGIN');

                const transactions = await client.query(
                    `SELECT t.id
                     FROM transactions t
                     JOIN transaction_entries te
                       ON te.user_id=t.user_id
                      AND te.transaction_id=t.id
                     WHERE t.user_id=$1
                       AND t.idempotency_key=ANY($2::varchar[])
                       AND te.account_id=ANY($3::uuid[])`,
                    [
                        userId,
                        [...keys],
                        [cashId, bankId, mobileId].filter(Boolean)
                    ]
                );

                const ids = transactions.rows.map(row => row.id);

                await client.query(
                    `DELETE FROM audit_logs
                     WHERE user_id=$1
                       AND entity_type='EXPENSE'
                       AND entity_id=ANY($2::uuid[])`,
                    [userId, ids]
                );

                await client.query(
                    `DELETE FROM envelope_allocations
                     WHERE user_id=$1 AND envelope_id=$2`,
                    [userId, envelopeId]
                );

                await client.query(
                    `DELETE FROM transaction_entries
                     WHERE user_id=$1
                       AND transaction_id=ANY($2::uuid[])`,
                    [userId, ids]
                );

                await client.query(
                    `DELETE FROM transactions
                     WHERE user_id=$1
                       AND id=ANY($2::uuid[])
                       AND transaction_type='REVERSAL'`,
                    [userId, ids]
                );

                await client.query(
                    `DELETE FROM transactions
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [userId, ids]
                );

                await client.query(
                    `DELETE FROM envelopes
                     WHERE user_id=$1 AND id=$2`,
                    [userId, envelopeId]
                );

                await client.query(
                    `DELETE FROM money_binders
                     WHERE user_id=$1 AND id=$2`,
                    [userId, binderId]
                );

                await client.query(
                    `DELETE FROM accounts
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [
                        userId,
                        [cashId,bankId,mobileId].filter(Boolean)
                    ]
                );

                await client.query(
                    `DELETE FROM categories
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [
                        userId,
                        [categoryId,incomeCategoryId].filter(Boolean)
                    ]
                );

                await client.query('COMMIT');

                console.log('Temporary expense test records removed.');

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
                await fetch(`${base}/auth/logout`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${token}` }
                });
            }
        } finally {
            await pool.end();
        }
    }
});
