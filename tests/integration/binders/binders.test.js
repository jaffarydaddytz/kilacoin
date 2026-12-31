import 'dotenv/config';
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000/api/v1';
const run = randomUUID();

let token;
let userId;
let cashId;
let bankId;
let binderId;
let foodId;
let transportId;
let destinationId;
let receiptId;
let transactionId;

async function api(path, body, expected, authenticated = true) {

    const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(authenticated
                ? { Authorization: `Bearer ${token}` }
                : {})
        },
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

before(async () => {

    const login = await api('/auth/login', {
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD
    }, 200, false);

    token = login.token;

    const user = await pool.query(
        `SELECT id FROM users
         WHERE LOWER(email)=LOWER($1)`,
        [process.env.TEST_USER_EMAIL]
    );

    userId = user.rows[0]?.id;

    if (!userId || !token) {
        throw new Error('Test authentication failed');
    }

    const accounts = await pool.query(
        `INSERT INTO accounts (
            user_id, money_type_id, name, opening_balance
         )
         VALUES
            ($1,1,$2,0),
            ($1,2,$3,0)
         RETURNING id,money_type_id`,
        [userId, `Cash ${run}`, `Bank ${run}`]
    );

    cashId = accounts.rows.find(a => a.money_type_id === 1).id;
    bankId = accounts.rows.find(a => a.money_type_id === 2).id;

    const category = await pool.query(
        `SELECT id FROM categories
         WHERE user_id=$1
           AND category_type='INCOME'
           AND status='ACTIVE'
         LIMIT 1`,
        [userId]
    );

    if (!category.rows.length) {
        throw new Error('Active income category required');
    }

    const tx = await pool.query(
        `INSERT INTO transactions (
            user_id, transaction_type, category_id,
            amount, currency, transaction_date
         )
         VALUES ($1,'INCOME',$2,500000,'TZS',CURRENT_DATE)
         RETURNING id`,
        [userId, category.rows[0].id]
    );

    transactionId = tx.rows[0].id;

    await pool.query(
        `INSERT INTO transaction_entries (
            user_id, transaction_id, account_id,
            signed_amount, currency
         )
         VALUES ($1,$2,$3,500000,'TZS')`,
        [userId, transactionId, cashId]
    );

    const receipt = await pool.query(
        `INSERT INTO income_receipts (
            user_id, transaction_id, receiving_account_id,
            received_amount, currency, received_at
         )
         VALUES ($1,$2,$3,500000,'TZS',NOW())
         RETURNING id`,
        [userId, transactionId, cashId]
    );

    receiptId = receipt.rows[0].id;
});

test('Create money binder', async () => {
    const data = await api('/money-binders', {
        account_id: cashId,
        name: 'My Cash Binder'
    }, 201);

    binderId = data.id;
});

test('Reject bank account binder', async () => {
    await api('/money-binders', {
        account_id: bankId,
        name: 'Invalid Binder'
    }, 400);
});

test('Reject duplicate binder', async () => {
    await api('/money-binders', {
        account_id: cashId,
        name: 'Duplicate Binder'
    }, 409);
});

test('Retrieve money binders', async () => {
    const rows = await api('/money-binders', undefined, 200);

    if (!rows.some(row => row.id === binderId)) {
        throw new Error('Binder missing');
    }
});

test('Create food envelope', async () => {
    const data = await api(`/money-binders/${binderId}/envelopes`, {
        name: 'Food',
        target_amount: '100000',
        allocation_period: 'MONTHLY'
    }, 201);

    foodId = data.id;
});

test('Create transport envelope', async () => {
    const data = await api(`/money-binders/${binderId}/envelopes`, {
        name: 'Transport'
    }, 201);

    transportId = data.id;
});

test('Reject duplicate envelope', async () => {
    await api(`/money-binders/${binderId}/envelopes`, {
        name: ' FOOD '
    }, 409);
});

test('Create envelope payday destination', async () => {
    const data = await api('/paydays/destinations', {
        name: `Food ${run}`,
        destination_type: 'ENVELOPE',
        linked_id: foodId
    }, 201);

    destinationId = data.id;
});

test('Automatically reserve payday allocation', async () => {
    await api(`/paydays/${receiptId}/allocations`, {
        destination_id: destinationId,
        amount: '100000'
    }, 201);

    const rows = await api(
        `/money-binders/${binderId}/envelopes`,
        undefined, 200
    );

    const food = rows.find(row => row.id === foodId);

    if (Number(food?.reserved_balance) !== 100000) {
        throw new Error('Automatic reservation failed');
    }
});

test('Reject duplicate payday allocation', async () => {
    await api(`/paydays/${receiptId}/allocations`, {
        destination_id: destinationId,
        amount: '100000'
    }, 409);
});

test('Reserve transport money manually', async () => {
    await api(`/envelopes/${transportId}/allocate`, {
        amount: '100000'
    }, 201);
});

test('Verify cash and reserved balances', async () => {

    const data = await api(
        `/money-binders/${binderId}`, undefined, 200
    );

    console.table({
        cash_balance: data.cash_balance,
        reserved_balance: data.reserved_balance,
        available_balance: data.available_balance
    });

    if (
        Number(data.cash_balance) !== 500000 ||
        Number(data.reserved_balance) !== 200000 ||
        Number(data.available_balance) !== 300000
    ) {
        throw new Error('Incorrect binder balances');
    }
});

test('Reject excessive cash reservation', async () => {
    await api(`/envelopes/${foodId}/allocate`, {
        amount: '300000.0001'
    }, 409);
});

test('Release reserved money', async () => {
    await api(`/envelopes/${transportId}/release`, {
        amount: '20000'
    }, 201);
});

test('Reject excessive envelope release', async () => {
    await api(`/envelopes/${transportId}/release`, {
        amount: '80001'
    }, 409);
});

test('Verify envelope history', async () => {
    const rows = await api(
        `/envelopes/${transportId}/history`,
        undefined, 200
    );

    if (rows.length !== 2) {
        throw new Error('Incorrect envelope history');
    }
});

test('Reject negative reservation', async () => {
    await api(`/envelopes/${foodId}/allocate`, {
        amount: '-5000'
    }, 400);
});

test('Reject invalid binder ID', async () => {
    await api('/money-binders/invalid', undefined, 400);
});

test('Reject unauthenticated access', async () => {
    await api('/money-binders', undefined, 401, false);
});

test('Rollback payday allocation when cash is insufficient', async () => {

    const extra = await api('/paydays/destinations', {
        name: `Transport ${run}`,
        destination_type: 'ENVELOPE',
        linked_id: transportId
    }, 201);

    await api(`/paydays/${receiptId}/allocations`, {
        destination_id: extra.id,
        amount: '350000'
    }, 409);

    const payday = await api(
        `/paydays/${receiptId}/allocations`,
        undefined, 200
    );

    const binder = await api(
        `/money-binders/${binderId}`,
        undefined, 200
    );

    if (
        Number(payday.allocated_amount) !== 100000 ||
        Number(binder.reserved_balance) !== 180000
    ) {
        throw new Error('Atomic rollback failed');
    }
});

after(async () => {

    try {
        if (userId && cashId) {

            const client = await pool.connect();

            try {
                await client.query('BEGIN');

                await client.query(
                    `DELETE FROM audit_logs
                     WHERE user_id=$1 AND (
                        (entity_type='ENVELOPE_ALLOCATION'
                         AND entity_id IN (
                            SELECT ea.id FROM envelope_allocations ea
                            JOIN envelopes e
                              ON e.user_id=ea.user_id
                             AND e.id=ea.envelope_id
                            WHERE ea.user_id=$1
                              AND e.money_binder_id=$2
                         ))
                        OR
                        (entity_type='PAYDAY_ALLOCATION'
                         AND entity_id IN (
                            SELECT id FROM payday_allocations
                            WHERE user_id=$1 AND income_receipt_id=$3
                         ))
                     )`,
                    [userId, binderId, receiptId]
                );

                await client.query(
                    `DELETE FROM payday_allocations
                     WHERE user_id=$1 AND income_receipt_id=$2`,
                    [userId, receiptId]
                );

                await client.query(
                    `DELETE FROM allocation_destinations
                     WHERE user_id=$1
                       AND linked_envelope_id IN (
                           SELECT id FROM envelopes
                           WHERE user_id=$1 AND money_binder_id=$2
                       )`,
                    [userId, binderId]
                );

                await client.query(
                    `DELETE FROM envelope_allocations
                     WHERE user_id=$1 AND envelope_id IN (
                        SELECT id FROM envelopes
                        WHERE user_id=$1 AND money_binder_id=$2
                     )`,
                    [userId, binderId]
                );

                await client.query(
                    `DELETE FROM envelopes
                     WHERE user_id=$1 AND money_binder_id=$2`,
                    [userId, binderId]
                );

                await client.query(
                    `DELETE FROM money_binders
                     WHERE user_id=$1 AND account_id=ANY($2::uuid[])`,
                    [userId, [cashId, bankId]]
                );

                await client.query(
                    `DELETE FROM income_receipts
                     WHERE user_id=$1 AND id=$2`,
                    [userId, receiptId]
                );

                await client.query(
                    `DELETE FROM transaction_entries
                     WHERE user_id=$1 AND transaction_id=$2`,
                    [userId, transactionId]
                );

                await client.query(
                    `DELETE FROM transactions
                     WHERE user_id=$1 AND id=$2`,
                    [userId, transactionId]
                );

                await client.query(
                    `DELETE FROM accounts
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [userId, [cashId, bankId]]
                );

                await client.query('COMMIT');

                console.log('Temporary binder test records removed.');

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
