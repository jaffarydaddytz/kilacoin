import { isDeepStrictEqual } from 'node:util';
import { pool } from '../../config/database.js';

export function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

async function transaction(callback) {
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const result = await callback(client);

        await client.query('COMMIT');

        return result;

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});

        if (error.code === '23505') {
            fail('Transaction already recorded or reversed', 409);
        }

        throw error;

    } finally {
        client.release();
    }
}

// Retrieve active expense categories
export const findExpenseCategories = async userId => {

    const result = await pool.query(
        `SELECT id, name, description
         FROM categories
         WHERE user_id=$1
           AND category_type='EXPENSE'
           AND status='ACTIVE'
         ORDER BY name,id`,
        [userId]
    );

    return result.rows;
};

// Lock the account during financial operations
async function lockAccount(client, userId, accountId) {

    const result = await client.query(
        `SELECT id, currency, name, money_type_id
         FROM accounts
         WHERE user_id=$1
           AND id=$2
           AND status='ACTIVE'
         FOR UPDATE`,
        [userId, accountId]
    );

    if (!result.rows.length) {
        fail('Active financial account not found', 404);
    }

    return result.rows[0];
}

// Verify envelope ownership and account association
async function verifyEnvelope(client, userId, accountId, envelopeId) {

    const result = await client.query(
        `SELECT e.id
         FROM envelopes e
         JOIN money_binders b
           ON b.user_id=e.user_id
          AND b.id=e.money_binder_id
         WHERE e.user_id=$1
           AND e.id=$2
           AND b.account_id=$3
           AND e.status='ACTIVE'
           AND b.status='ACTIVE'
         FOR SHARE OF e,b`,
        [userId, envelopeId, accountId]
    );

    if (!result.rows.length) {
        fail('Envelope does not belong to this active account');
    }
}

// Verify available money using PostgreSQL decimal calculations
async function verifyBalance(client, userId, data) {

    const result = await client.query(
        `SELECT
            v.current_balance >= $3::numeric AS sufficient_balance,

            v.current_balance - COALESCE((
                SELECT SUM(ev.reserved_balance)
                FROM v_envelope_balances ev
                JOIN money_binders b
                  ON b.user_id=ev.user_id
                 AND b.id=ev.money_binder_id
                WHERE b.user_id=$1
                  AND b.account_id=$2
            ),0) >= $3::numeric AS sufficient_unreserved,

            COALESCE((
                SELECT reserved_balance
                FROM v_envelope_balances
                WHERE user_id=$1
                  AND envelope_id=$4
            ),0) >= $3::numeric AS sufficient_envelope

         FROM v_account_balances v
         WHERE v.user_id=$1
           AND v.account_id=$2`,
        [
            userId,
            data.account_id,
            data.amount,
            data.envelope_id
        ]
    );

    const balance = result.rows[0];

    if (!balance?.sufficient_balance) {
        fail('Insufficient account balance', 409);
    }

    if (data.envelope_id && !balance.sufficient_envelope) {
        fail('Insufficient envelope balance', 409);
    }

    if (!data.envelope_id && !balance.sufficient_unreserved) {
        fail('Insufficient unreserved balance', 409);
    }
}

// Insert expense or compensating reversal
async function writeMovement(client, userId, data) {

    const reversal = Boolean(data.reversal_of_id);

    const result = await client.query(
        `WITH settings AS (
            SELECT COALESCE(
                (SELECT timezone FROM user_settings WHERE user_id=$1),
                'Africa/Dar_es_Salaam'
            ) AS timezone
         )
         INSERT INTO transactions (
            user_id,
            transaction_type,
            category_id,
            amount,
            currency,
            description,
            transaction_date,
            transaction_time,
            transaction_timezone,
            occurred_at,
            idempotency_key,
            reversal_of_id
         )
         SELECT
            $1, $2, $3, $4::numeric, $5, $6,
            ($7::timestamptz AT TIME ZONE timezone)::date,
            ($7::timestamptz AT TIME ZONE timezone)::time,
            timezone,
            $7::timestamptz,
            $8,
            $9
         FROM settings
         RETURNING id, transaction_type, category_id,
            amount, currency, description,
            TO_CHAR(transaction_date,'YYYY-MM-DD') AS transaction_date,
            transaction_time, transaction_timezone,
            occurred_at, status, recorded_at, reversal_of_id`,
        [
            userId,
            reversal ? 'REVERSAL' : 'EXPENSE',
            data.category_id,
            data.amount,
            data.currency,
            data.description,
            data.occurred_at,
            data.idempotency_key,
            data.reversal_of_id ?? null
        ]
    );

    const movement = result.rows[0];

    // Actual financial account movement
    await client.query(
        `INSERT INTO transaction_entries (
            user_id, transaction_id, account_id,
            envelope_id, signed_amount, currency
         )
         VALUES (
            $1,$2,$3,$4,
            CASE WHEN $5::boolean
                THEN $6::numeric
                ELSE -$6::numeric
            END,
            $7
         )`,
        [
            userId,
            movement.id,
            data.account_id,
            data.envelope_id,
            reversal,
            data.amount,
            data.currency
        ]
    );

    // Update reservation history separately
    if (data.envelope_id) {

        await client.query(
            `INSERT INTO envelope_allocations (
                user_id, envelope_id, allocation_type,
                amount, transaction_id, description
             )
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [
                userId,
                data.envelope_id,
                reversal ? 'ADJUST' : 'SPEND',
                data.amount,
                movement.id,
                data.description
            ]
        );
    }

    const output = {
        ...movement,
        account_id: data.account_id,
        envelope_id: data.envelope_id
    };

    // Preserve an audit record
    await client.query(
        `INSERT INTO audit_logs (
            user_id, action, entity_type, entity_id, new_data
         )
         VALUES ($1,$2,'EXPENSE',$3,$4::jsonb)`,
        [
            userId,
            reversal ? 'REVERSE' : 'CREATE',
            movement.id,
            JSON.stringify(output)
        ]
    );

    return output;
}

// Record expense
export const insertExpense = async (userId, data, review = {}) => {

    return transaction(async client => {

        const account = await lockAccount(
            client, userId, data.account_id
        );

        const duplicate = await client.query(
            `SELECT id FROM transactions
             WHERE user_id=$1 AND idempotency_key=$2`,
            [userId, data.idempotency_key]
        );

        if (duplicate.rows.length) {
            fail('Transaction already recorded', 409);
        }

        const category = await client.query(
            `SELECT id FROM categories
             WHERE user_id=$1
               AND id=$2
               AND category_type='EXPENSE'
               AND status='ACTIVE'
             FOR SHARE`,
            [userId, data.category_id]
        );

        if (!category.rows.length) {
            fail('Invalid expense category');
        }

        if (data.envelope_id) {

            await verifyEnvelope(
                client,
                userId,
                data.account_id,
                data.envelope_id
            );
        }

        await verifyBalance(client, userId, data);

        // Calculate the impact before posting an expense.
        const result = await client.query(
            `SELECT
                a.name AS account_name,
                a.currency,
                c.name AS category_name,
                e.name AS envelope_name,

                CASE
                    WHEN p.is_savings
                      OR p.code = 'SAVINGS'
                        THEN 'SAVINGS'

                    WHEN p.code = 'INCOME'
                        THEN 'INCOME'

                    ELSE NULL
                END AS warning,

                v.current_balance::text
                    AS balance_before,

                (v.current_balance - $3::numeric)::text
                    AS balance_after,

                ev.reserved_balance::text
                    AS envelope_before,

                (ev.reserved_balance - $3::numeric)::text
                    AS envelope_after

             FROM accounts a

             JOIN v_account_balances v
               ON v.user_id = a.user_id
              AND v.account_id = a.id

             JOIN categories c
               ON c.user_id = a.user_id
              AND c.id = $5

             LEFT JOIN account_purposes p
               ON p.id = a.account_purpose_id
              AND (
                  p.user_id IS NULL
                  OR p.user_id = a.user_id
              )

             LEFT JOIN envelopes e
               ON e.user_id = a.user_id
              AND e.id = $4

             LEFT JOIN v_envelope_balances ev
               ON ev.user_id = e.user_id
              AND ev.envelope_id = e.id

             WHERE a.user_id = $1
               AND a.id = $2`,
            [
                userId,
                data.account_id,
                data.amount,
                data.envelope_id,
                data.category_id
            ]
        );

        const row = result.rows[0];

        if (
            !row ||
            (
                data.envelope_id &&
                row.envelope_before == null
            )
        ) {
            fail('Balance unavailable', 409);
        }

        const snapshot = {
            ...data,
            ...row
        };

        // Preview never creates a financial transaction.
        if (review.preview) {
            return snapshot;
        }

        // Require confirmation for savings and income accounts.
        // Revalidate any supplied confirmation.
        if (
            row.warning ||
            review.confirmation !== undefined
        ) {
            if (
                !isDeepStrictEqual(
                    review.confirmation,
                    snapshot
                )
            ) {
                fail(
                    'Review the expense and confirm the current amounts',
                    409
                );
            }
        }

        return writeMovement(client, userId, {
            ...data,
            currency: account.currency
        });
    });
};

// Retrieve expense history or individual expense
export const findExpenses = async (
    userId,
    expenseId = null,
    limit = 50,
    offset = 0
) => {

    const result = await pool.query(
        `SELECT
            t.id,
            t.amount,
            t.currency,
            t.description,
            t.category_id,
            c.name AS category_name,
            te.account_id,
            a.name AS account_name,
            te.envelope_id,
            e.name AS envelope_name,
            TO_CHAR(t.transaction_date,'YYYY-MM-DD')
                AS transaction_date,
            t.transaction_time,
            t.transaction_timezone,
            t.occurred_at,
            t.recorded_at,
            CASE
                WHEN r.id IS NOT NULL THEN 'REVERSED'
                ELSE t.status
            END AS status,
            r.id AS reversal_id
         FROM transactions t
         JOIN transaction_entries te
           ON te.user_id=t.user_id
          AND te.transaction_id=t.id
         JOIN accounts a
           ON a.user_id=t.user_id
          AND a.id=te.account_id
         JOIN categories c
           ON c.user_id=t.user_id
          AND c.id=t.category_id
         LEFT JOIN envelopes e
           ON e.user_id=te.user_id
          AND e.id=te.envelope_id
         LEFT JOIN transactions r
           ON r.user_id=t.user_id
          AND r.reversal_of_id=t.id
          AND r.status='POSTED'
         WHERE t.user_id=$1
           AND t.transaction_type='EXPENSE'
           AND ($2::uuid IS NULL OR t.id=$2)
         ORDER BY
            t.transaction_date DESC,
            t.transaction_time DESC NULLS LAST,
            t.recorded_at DESC,
            t.id DESC
         LIMIT $3 OFFSET $4`,
        [userId, expenseId, limit, offset]
    );

    if (expenseId && !result.rows.length) {
        fail('Expense not found', 404);
    }

    return expenseId ? result.rows[0] : result.rows;
};

// Reverse an expense without deleting financial history
export const reverseExpenseRecord = async (
    userId, expenseId, reason, key
) => {

    return transaction(async client => {

        const result = await client.query(
            `SELECT
                t.id,
                t.category_id,
                t.amount,
                t.currency,
                te.account_id,
                te.envelope_id
             FROM transactions t
             JOIN transaction_entries te
               ON te.user_id=t.user_id
              AND te.transaction_id=t.id
             WHERE t.user_id=$1
               AND t.id=$2
               AND t.transaction_type='EXPENSE'
               AND t.status='POSTED'
               AND te.signed_amount=-t.amount
               AND te.currency=t.currency
             FOR UPDATE OF t`,
            [userId, expenseId]
        );

        if (!result.rows.length) {
            fail('Expense not found', 404);
        }

        const expense = result.rows[0];

        const check = await client.query(
            `SELECT
                EXISTS (
                    SELECT 1 FROM transactions
                    WHERE user_id=$1 AND reversal_of_id=$2
                ) AS reversed,

                (
                    SELECT COUNT(*) FROM transaction_entries
                    WHERE user_id=$1 AND transaction_id=$2
                )::int AS entries,

                EXISTS (
                    SELECT 1 FROM transaction_allocations
                    WHERE user_id=$1 AND transaction_id=$2
                ) AS has_allocations`,
            [userId, expenseId]
        );

        if (check.rows[0].reversed) {
            fail('Expense already reversed', 409);
        }

        if (
            check.rows[0].entries !== 1 ||
            check.rows[0].has_allocations
        ) {
            fail('Expense requires additional reversal handling', 409);
        }

        const account = await lockAccount(
            client, userId, expense.account_id
        );

        if (account.currency !== expense.currency) {
            fail('Account currency mismatch', 409);
        }

        if (expense.envelope_id) {

            await verifyEnvelope(
                client,
                userId,
                expense.account_id,
                expense.envelope_id
            );

            const spend = await client.query(
                `SELECT id FROM envelope_allocations
                 WHERE user_id=$1
                   AND transaction_id=$2
                   AND envelope_id=$3
                   AND allocation_type='SPEND'
                   AND amount=$4::numeric`,
                [
                    userId,
                    expenseId,
                    expense.envelope_id,
                    expense.amount
                ]
            );

            if (spend.rows.length !== 1) {
                fail('Original envelope spending record unavailable', 409);
            }
        }

        return writeMovement(client, userId, {
            ...expense,
            reversal_of_id: expenseId,
            description: reason,
            occurred_at: new Date().toISOString(),
            idempotency_key: key
        });
    });
};
