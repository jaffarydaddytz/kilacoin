import 'dotenv/config';
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000/api/v1';

let token;
let userId;
let accountId;
let transactionId;
let receiptId;
let foodId;
let transportId;

const destinations = [];
const run = randomUUID();

async function request(path, body, expected, authenticated = true) {
    const response = await fetch(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(authenticated
                ? { Authorization: `Bearer ${token}` }
                : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    });

    const text = await response.text();

    if (response.status !== expected) {
        throw new Error(
            `${path} expected ${expected}, received ${response.status}: ${text.slice(0,200)}`
        );
    }

    return JSON.parse(text).data;
}

before(async () => {

    const login = await request('/auth/login', {
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD
    }, 200, false);

    token = login.token;

    const identity = await pool.query(
        'SELECT id FROM users WHERE LOWER(email)=LOWER($1)',
        [process.env.TEST_USER_EMAIL]
    );

    userId = identity.rows[0]?.id;

    if (!token || !userId) throw new Error('Test login failed');

    const account = await pool.query(
        `INSERT INTO accounts (user_id, money_type_id, name)
         VALUES ($1,1,$2) RETURNING id`,
        [userId, `Allocation test ${run}`]
    );

    accountId = account.rows[0].id;


    // Retrieve active income category belonging to test user
    const incomeCategory = await pool.query(
        `SELECT id, name
         FROM categories
         WHERE user_id = $1
           AND category_type = 'INCOME'
           AND status = 'ACTIVE'
         ORDER BY name, id
         LIMIT 1`,
        [userId]
    );

    if (!incomeCategory.rows.length) {
        throw new Error('Test user has no active income category.');
    }

    const categoryId = incomeCategory.rows[0].id;

    console.log('Income category:', incomeCategory.rows[0].name);

    // Create categorized income transaction
    const transaction = await pool.query(
        `INSERT INTO transactions (
            user_id,
            transaction_type,
            category_id,
            amount,
            transaction_date
        )
        VALUES ($1, 'INCOME', $2, 500000, CURRENT_DATE)
        RETURNING id`,
        [userId, categoryId]
    );

    transactionId = transaction.rows[0].id;

    await pool.query(
        `INSERT INTO transaction_entries (
            user_id, transaction_id, account_id,
            signed_amount, currency
         ) VALUES ($1,$2,$3,500000,'TZS')`,
        [userId, transactionId, accountId]
    );

    const receipt = await pool.query(
        `INSERT INTO income_receipts (
            user_id, transaction_id, receiving_account_id,
            received_amount, currency, received_at
         ) VALUES ($1,$2,$3,500000,'TZS',NOW())
         RETURNING id`,
        [userId, transactionId, accountId]
    );

    receiptId = receipt.rows[0].id;
});

async function destination(name) {
    const result = await request('/paydays/destinations', {
        name: `${name} ${run}`,
        destination_type: 'EXPENSE'
    }, 201);

    destinations.push(result.id);
    return result.id;
}

test('Create food destination', async () => {
    foodId = await destination('Food');
});

test('Create transport destination', async () => {
    transportId = await destination('Transport');
});

test('Retrieve allocation destinations', async () => {
    const rows = await request('/paydays/destinations', undefined, 200);

    if (!rows.some(row => row.id === foodId)) {
        throw new Error('Food destination missing');
    }
});

test('Reject invalid destination type', async () => {
    await request('/paydays/destinations', {
        name: 'Invalid',
        destination_type: 'INVALID'
    }, 400);
});

test('Reject nonexistent linked account', async () => {
    await request('/paydays/destinations', {
        name: 'Missing account',
        destination_type: 'ACCOUNT',
        linked_id: randomUUID()
    }, 400);
});

test('Allocate 100000 to food', async () => {
    await request(`/paydays/${receiptId}/allocations`, {
        destination_id: foodId,
        amount: '100000'
    }, 201);
});

test('Allocate 100000 to transport', async () => {
    await request(`/paydays/${receiptId}/allocations`, {
        destination_id: transportId,
        amount: '100000'
    }, 201);
});

test('Reject duplicate allocation', async () => {
    await request(`/paydays/${receiptId}/allocations`, {
        destination_id: foodId,
        amount: '10000'
    }, 409);
});

test('Reject excessive allocation', async () => {
    const rentId = await destination('Rent');

    await request(`/paydays/${receiptId}/allocations`, {
        destination_id: rentId,
        amount: '300000.0001'
    }, 409);
});

test('Reject negative allocation', async () => {
    await request(`/paydays/${receiptId}/allocations`, {
        destination_id: foodId,
        amount: '-100'
    }, 400);
});

test('Verify remaining payday amount', async () => {
    const data = await request(
        `/paydays/${receiptId}/allocations`, undefined, 200
    );

    if (
        Number(data.allocated_amount) !== 200000 ||
        Number(data.unallocated_amount) !== 300000 ||
        data.allocations.length !== 2
    ) {
        throw new Error('Incorrect allocation calculation');
    }

    console.table({
        received: data.received_amount,
        allocated: data.allocated_amount,
        remaining: data.unallocated_amount
    });
});

test('Allocations preserve account balance', async () => {
    const result = await pool.query(
        `SELECT current_balance FROM v_account_balances
         WHERE user_id=$1 AND account_id=$2`,
        [userId, accountId]
    );

    if (Number(result.rows[0].current_balance) !== 500000) {
        throw new Error('Account balance incorrectly changed');
    }
});

test('Reject unauthenticated allocation', async () => {
    await request(`/paydays/${receiptId}/allocations`, {
        destination_id: foodId,
        amount: '1000'
    }, 401, false);
});

after(async () => {
    try {
        if (userId) {
            const client = await pool.connect();

            try {
                await client.query('BEGIN');

                await client.query(
                    `DELETE FROM audit_logs
                     WHERE user_id=$1
                       AND entity_type='PAYDAY_ALLOCATION'
                       AND entity_id IN (
                           SELECT id FROM payday_allocations
                           WHERE user_id=$1 AND income_receipt_id=$2
                       )`,
                    [userId, receiptId]
                );

                await client.query(
                    `DELETE FROM payday_allocations
                     WHERE user_id=$1 AND income_receipt_id=$2`,
                    [userId, receiptId]
                );

                await client.query(
                    `DELETE FROM allocation_destinations
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [userId, destinations]
                );

                await client.query(
                    'DELETE FROM income_receipts WHERE user_id=$1 AND id=$2',
                    [userId, receiptId]
                );

                await client.query(
                    `DELETE FROM transaction_entries
                     WHERE user_id=$1 AND transaction_id=$2`,
                    [userId, transactionId]
                );

                await client.query(
                    'DELETE FROM transactions WHERE user_id=$1 AND id=$2',
                    [userId, transactionId]
                );

                await client.query(
                    'DELETE FROM accounts WHERE user_id=$1 AND id=$2',
                    [userId, accountId]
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
