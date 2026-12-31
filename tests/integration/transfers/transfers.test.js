import 'dotenv/config';
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000/api/v1';
const run = randomUUID();

let token;
let userId;
let bank;
let cash;
let mobile;
let foreign;
let feeCategory;
let incomeCategory;
let transferId;
let feeId;
let binderId;
let envelopeId;
let destinationId;
let receiptId;
let incomeId;

const accountIds = [];

async function api(
    path, body, expected,
    key = randomUUID(), authenticated = true
) {

    const headers = {
        'Content-Type': 'application/json'
    };

    if (authenticated) {
        headers.Authorization = `Bearer ${token}`;
    }

    if (key && body !== undefined) {
        headers['Idempotency-Key'] = key;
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

function transfer(source, destination, amount, extra = {}) {
    return {
        source_account_id: source,
        destination_account_id: destination,
        amount,
        ...extra
    };
}

async function balance(id) {

    const result = await pool.query(
        `SELECT current_balance
         FROM v_account_balances
         WHERE user_id=$1 AND account_id=$2`,
        [userId, id]
    );

    return Number(result.rows[0].current_balance);
}

before(async () => {

    const login = await api('/auth/login', {
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD
    }, 200, null, false);

    token = login.token;

    const user = await pool.query(
        `SELECT id FROM users WHERE LOWER(email)=LOWER($1)`,
        [process.env.TEST_USER_EMAIL]
    );

    userId = user.rows[0]?.id;

    if (!userId || !token) {
        throw new Error('Test authentication failed');
    }

    const categories = await pool.query(
        `INSERT INTO categories (
            user_id,name,category_type
         )
         VALUES
            ($1,$2,'EXPENSE'),
            ($1,$3,'INCOME')
         RETURNING id,category_type`,
        [userId, `Fees ${run}`, `Income ${run}`]
    );

    feeCategory = categories.rows.find(
        row => row.category_type === 'EXPENSE'
    ).id;

    incomeCategory = categories.rows.find(
        row => row.category_type === 'INCOME'
    ).id;

    const result = await pool.query(
        `INSERT INTO accounts (
            user_id,money_type_id,name,opening_balance,currency
         )
         VALUES
            ($1,2,$2,0,'TZS'),
            ($1,1,$3,100000,'TZS'),
            ($1,3,$4,50000,'TZS'),
            ($1,2,$5,100,'USD')
         RETURNING id,money_type_id,currency`,
        [
            userId,
            `Bank ${run}`,
            `Cash ${run}`,
            `Mobile ${run}`,
            `Foreign ${run}`
        ]
    );

    accountIds.push(...result.rows.map(row => row.id));

    bank = result.rows.find(
        row => row.money_type_id === 2 && row.currency === 'TZS'
    ).id;

    cash = result.rows.find(row => row.money_type_id === 1).id;
    mobile = result.rows.find(row => row.money_type_id === 3).id;
    foreign = result.rows.find(row => row.currency === 'USD').id;

    const income = await pool.query(
        `INSERT INTO transactions (
            user_id,transaction_type,category_id,
            amount,currency,transaction_date
         )
         VALUES ($1,'INCOME',$2,500000,'TZS',CURRENT_DATE)
         RETURNING id`,
        [userId, incomeCategory]
    );

    incomeId = income.rows[0].id;

    await pool.query(
        `INSERT INTO transaction_entries (
            user_id,transaction_id,account_id,
            signed_amount,currency
         )
         VALUES ($1,$2,$3,500000,'TZS')`,
        [userId, incomeId, bank]
    );

    const receipt = await pool.query(
        `INSERT INTO income_receipts (
            user_id,transaction_id,receiving_account_id,
            received_amount,currency,received_at
         )
         VALUES ($1,$2,$3,500000,'TZS',NOW())
         RETURNING id`,
        [userId, incomeId, bank]
    );

    receiptId = receipt.rows[0].id;

    const binder = await api('/money-binders', {
        account_id: cash,
        name: `Binder ${run}`
    }, 201);

    binderId = binder.id;

    const envelope = await api(
        `/money-binders/${binderId}/envelopes`,
        { name: 'Transport' },
        201
    );

    envelopeId = envelope.id;

    const destination = await api('/paydays/destinations', {
        name: `Transport ${run}`,
        destination_type: 'ENVELOPE',
        linked_id: envelopeId
    }, 201);

    destinationId = destination.id;
});

test('Transfer bank to mobile money with fee', async () => {

    const data = await api('/transfers', transfer(
        bank, mobile, '100000', {
            fee_amount: '1000',
            fee_category_id: feeCategory,
            description: 'Bank to mobile wallet'
        }
    ), 201);

    transferId = data.id;
    feeId = data.fee_transaction_id;

    if (!transferId || !feeId) {
        throw new Error('Transfer or fee transaction missing');
    }
});

test('Verify transfer balances and fee deduction', async () => {

    const source = await balance(bank);
    const destination = await balance(mobile);

    console.table({
        bank: source,
        mobile: destination,
        combined: source + destination
    });

    if (source !== 399000 || destination !== 150000) {
        throw new Error('Incorrect transfer balances');
    }
});

test('Verify balanced transfer ledger', async () => {

    const result = await pool.query(
        `SELECT COUNT(*)::int AS entries,
                SUM(signed_amount) AS net
         FROM transaction_entries
         WHERE user_id=$1 AND transaction_id=$2`,
        [userId, transferId]
    );

    if (
        result.rows[0].entries !== 2 ||
        Number(result.rows[0].net) !== 0
    ) {
        throw new Error('Unbalanced transfer');
    }
});

test('Verify fee recorded separately as expense', async () => {

    const fee = await api(`/expenses/${feeId}`, undefined, 200);

    if (Number(fee.amount) !== 1000 || fee.account_id !== bank) {
        throw new Error('Incorrect transfer fee');
    }
});

test('Retrieve transfer history', async () => {
    const rows = await api('/transfers', undefined, 200);

    if (!rows.some(row => row.id === transferId)) {
        throw new Error('Transfer missing from history');
    }
});

test('Retrieve individual transfer', async () => {
    const data = await api(`/transfers/${transferId}`, undefined, 200);

    if (data.id !== transferId || data.fee_transaction_id !== feeId) {
        throw new Error('Incorrect transfer details');
    }
});

test('Reject same-account transfer', async () => {
    await api('/transfers', transfer(bank,bank,'1000'),400);
});

test('Reject zero amount', async () => {
    await api('/transfers', transfer(bank,cash,'0'),400);
});

test('Reject negative amount', async () => {
    await api('/transfers', transfer(bank,cash,'-100'),400);
});

test('Reject excessive decimal precision', async () => {
    await api('/transfers', transfer(bank,cash,'100.00001'),400);
});

test('Reject negative transfer fee', async () => {
    await api('/transfers', transfer(bank,cash,'1000',{
        fee_amount: '-10'
    }),400);
});

test('Reject missing expense category for fee', async () => {
    await api('/transfers', transfer(bank,cash,'1000',{
        fee_amount: '100'
    }),400);
});

test('Reject income category for fee', async () => {
    await api('/transfers', transfer(bank,cash,'1000',{
        fee_amount: '100',
        fee_category_id: incomeCategory
    }),400);
});

test('Reject insufficient funds', async () => {
    await api('/transfers', transfer(bank,cash,'400000'),409);
});

test('Include fee in available balance check', async () => {
    await api('/transfers', transfer(bank,cash,'399000',{
        fee_amount: '1',
        fee_category_id: feeCategory
    }),409);
});

test('Reject different currencies', async () => {
    await api('/transfers', transfer(bank,foreign,'100'),400);
});

test('Reject nonexistent destination account', async () => {
    await api('/transfers', transfer(bank,randomUUID(),'1000'),404);
});

test('Reject missing idempotency key', async () => {
    await api('/transfers', transfer(bank,cash,'1000'),400,null);
});

test('Reject unauthenticated transfers', async () => {
    await api('/transfers', transfer(bank,cash,'1000'),401,null,false);
});

test('Reverse transfer principal', async () => {

    await api(`/transfers/${transferId}/reverse`, {
        reason: 'Incorrect transfer'
    },201);

    if (
        await balance(bank) !== 499000 ||
        await balance(mobile) !== 50000
    ) {
        throw new Error('Transfer reversal calculation failed');
    }
});

test('Reject duplicate reversal', async () => {
    await api(`/transfers/${transferId}/reverse`, {
        reason: 'Duplicate reversal'
    },409);
});

test('Preserve reversal history', async () => {
    const data = await api(`/transfers/${transferId}`,undefined,200);

    if (data.status !== 'REVERSED' || !data.reversal_id) {
        throw new Error('Reversal history missing');
    }
});

test('Prevent duplicate transfer submission', async () => {

    const key = randomUUID();

    await api('/transfers', transfer(bank,cash,'10000'),201,key);

    await api('/transfers', transfer(bank,cash,'10000'),409,key);

    if (await balance(cash) !== 110000) {
        throw new Error('Duplicate transfer detected');
    }
});

test('Require bank-to-cash transfer before envelope allocation', async () => {

    await api(`/paydays/${receiptId}/allocations`, {
        destination_id: destinationId,
        amount: '50000'
    },409);
});

test('Prevent reversed transfer from funding envelope', async () => {

    const data = await api(
        '/transfers', transfer(bank,cash,'50000'),201
    );

    await api(`/transfers/${data.id}/reverse`, {
        reason: 'Transfer cancelled'
    },201);

    await api(`/paydays/${receiptId}/allocations`, {
        destination_id: destinationId,
        amount: '50000',
        transfer_id: data.id
    },409);
});

let fundedTransferId;

test('Transfer bank income to cash and reserve envelope', async () => {

    const data = await api(
        '/transfers', transfer(bank,cash,'100000'),201
    );

    fundedTransferId = data.id;

    await api(`/paydays/${receiptId}/allocations`, {
        destination_id: destinationId,
        amount: '100000',
        transfer_id: fundedTransferId
    },201);

    const binder = await api(
        `/money-binders/${binderId}`,undefined,200
    );

    console.table({
        cash_balance: binder.cash_balance,
        reserved: binder.reserved_balance,
        available: binder.available_balance
    });

    if (
        Number(binder.cash_balance) !== 210000 ||
        Number(binder.reserved_balance) !== 100000 ||
        Number(binder.available_balance) !== 110000
    ) {
        throw new Error('Transfer allocation integration failed');
    }
});

test('Protect money reserved in envelopes', async () => {
    await api('/transfers', transfer(cash,bank,'110001'),409);
});

test('Prevent reversal of allocated transfer', async () => {

    await api(`/transfers/${fundedTransferId}/reverse`, {
        reason: 'Transfer already allocated'
    },409);
});

test('Transfer unreserved cash back to bank', async () => {

    await api('/transfers', transfer(cash,bank,'10000'),201);

    if (await balance(cash) !== 200000) {
        throw new Error('Cash transfer failed');
    }
});

test('Prevent concurrent transfer overspending', async () => {

    const results = await Promise.all(
        [randomUUID(), randomUUID()].map(async key => {

            const response = await fetch(`${base}/transfers`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Idempotency-Key': key
                },
                body: JSON.stringify(
                    transfer(mobile,bank,'30000')
                )
            });

            await response.text();

            return response.status;
        })
    );

    if (results.sort().join(',') !== '201,409') {
        throw new Error(`Unexpected concurrent results: ${results}`);
    }

    if (await balance(mobile) !== 20000) {
        throw new Error('Concurrent transfer calculation failed');
    }
});

after(async () => {

    try {
        if (userId) {

            const client = await pool.connect();

            try {
                await client.query('BEGIN');

                const transactions = await client.query(
                    `SELECT DISTINCT transaction_id
                     FROM transaction_entries
                     WHERE user_id=$1
                       AND account_id=ANY($2::uuid[])
                       AND NOT EXISTS (
                           SELECT 1
                           FROM transaction_entries other
                           WHERE other.user_id=$1
                             AND other.transaction_id=
                                 transaction_entries.transaction_id
                             AND NOT (
                                 other.account_id=ANY($2::uuid[])
                             )
                       )`,
                    [userId,accountIds]
                );

                const ids = transactions.rows.map(
                    row => row.transaction_id
                );

                await client.query(
                    `DELETE FROM audit_logs
                     WHERE user_id=$1 AND (
                        (
                            entity_type IN ('TRANSFER','EXPENSE')
                            AND entity_id=ANY($2::uuid[])
                        )
                        OR (
                            entity_type='ENVELOPE_ALLOCATION'
                            AND entity_id IN (
                                SELECT id FROM envelope_allocations
                                WHERE user_id=$1 AND envelope_id=$3
                            )
                        )
                        OR (
                            entity_type='PAYDAY_ALLOCATION'
                            AND entity_id IN (
                                SELECT id FROM payday_allocations
                                WHERE user_id=$1
                                  AND income_receipt_id=$4
                            )
                        )
                     )`,
                    [userId,ids,envelopeId,receiptId]
                );

                await client.query(
                    `DELETE FROM payday_allocations
                     WHERE user_id=$1 AND income_receipt_id=$2`,
                    [userId,receiptId]
                );

                await client.query(
                    `DELETE FROM allocation_destinations
                     WHERE user_id=$1 AND id=$2`,
                    [userId,destinationId]
                );

                await client.query(
                    `DELETE FROM envelope_allocations
                     WHERE user_id=$1 AND envelope_id=$2`,
                    [userId,envelopeId]
                );

                await client.query(
                    `DELETE FROM income_receipts
                     WHERE user_id=$1 AND id=$2`,
                    [userId,receiptId]
                );

                await client.query(
                    `DELETE FROM transaction_entries
                     WHERE user_id=$1 AND transaction_id=ANY($2::uuid[])`,
                    [userId,ids]
                );

                await client.query(
                    `DELETE FROM transactions
                     WHERE user_id=$1
                       AND id=ANY($2::uuid[])
                       AND transaction_type='REVERSAL'`,
                    [userId,ids]
                );

                await client.query(
                    `DELETE FROM transactions
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [userId,ids]
                );

                await client.query(
                    `DELETE FROM envelopes
                     WHERE user_id=$1 AND id=$2`,
                    [userId,envelopeId]
                );

                await client.query(
                    `DELETE FROM money_binders
                     WHERE user_id=$1 AND id=$2`,
                    [userId,binderId]
                );

                await client.query(
                    `DELETE FROM accounts
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [userId,accountIds]
                );

                await client.query(
                    `DELETE FROM categories
                     WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                    [
                        userId,
                        [feeCategory,incomeCategory].filter(Boolean)
                    ]
                );

                await client.query('COMMIT');

                console.log('Temporary transfer test records removed.');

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
