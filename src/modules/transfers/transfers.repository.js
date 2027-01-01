import { isDeepStrictEqual } from 'node:util';
import { pool } from '../../config/database.js';

export function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

// Execute financial operations atomically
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
            fail('Transfer already recorded or reversed', 409);
        }

        throw error;

    } finally {
        client.release();
    }
}

// Lock accounts in consistent order
async function lockAccounts(client, userId, sourceId, destinationId) {

    const result = await client.query(
        `SELECT id, name, currency, money_type_id
         FROM accounts
         WHERE user_id=$1
           AND id=ANY($2::uuid[])
           AND status='ACTIVE'
         ORDER BY id
         FOR UPDATE`,
        [userId, [sourceId, destinationId]]
    );

    if (result.rows.length !== 2) {
        fail('One or both active accounts were not found', 404);
    }

    const source = result.rows.find(row => row.id === sourceId);

    const destination = result.rows.find(
        row => row.id === destinationId
    );

    if (source.currency !== destination.currency) {
        fail('Transfers require matching account currencies');
    }

    return { source, destination };
}

// Protect cash reserved inside envelopes
async function verifyAvailableBalance(
    client, userId, accountId, amount, fee
) {

    const result = await client.query(
        `SELECT
            v.current_balance,
            v.current_balance - COALESCE((
                SELECT SUM(ev.reserved_balance)
                FROM v_envelope_balances ev
                JOIN money_binders b
                  ON b.user_id=ev.user_id
                 AND b.id=ev.money_binder_id
                WHERE b.user_id=$1
                  AND b.account_id=$2
            ),0) >= ($3::numeric + $4::numeric) AS allowed
         FROM v_account_balances v
         WHERE v.user_id=$1
           AND v.account_id=$2`,
        [userId, accountId, amount, fee]
    );

    if (!result.rows[0]?.allowed) {
        fail('Insufficient unreserved account balance', 409);
    }
}

// Create transaction header
async function insertTransaction(client, userId, data) {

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
            $1,$2,$3,$4::numeric,$5,$6,
            ($7::timestamptz AT TIME ZONE timezone)::date,
            ($7::timestamptz AT TIME ZONE timezone)::time,
            timezone,
            $7::timestamptz,
            $8,$9
         FROM settings
         RETURNING
            id, transaction_type, amount, currency,
            description, status, occurred_at,
            recorded_at, reversal_of_id,
            TO_CHAR(transaction_date,'YYYY-MM-DD')
                AS transaction_date,
            transaction_time`,
        [
            userId,
            data.type,
            data.category_id ?? null,
            data.amount,
            data.currency,
            data.description,
            data.occurred_at,
            data.key,
            data.reversal_of_id ?? null
        ]
    );

    return result.rows[0];
}

// Record equal and opposite ledger entries
async function insertTransferEntries(
    client, userId, transactionId,
    sourceId, destinationId, amount, currency
) {

    await client.query(
        `INSERT INTO transaction_entries (
            user_id, transaction_id,
            account_id, signed_amount, currency
         )
         VALUES
            ($1,$2,$3,-$5::numeric,$6),
            ($1,$2,$4,$5::numeric,$6)`,
        [
            userId,
            transactionId,
            sourceId,
            destinationId,
            amount,
            currency
        ]
    );
}

// Record financial audit
async function audit(client, userId, action, type, data) {

    await client.query(
        `INSERT INTO audit_logs (
            user_id, action, entity_type, entity_id, new_data
         )
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [userId, action, type, data.id, JSON.stringify(data)]
    );
}

// Create transfer and optional fee expense
export const insertTransfer = async (userId, data, review = {}) => {

    return transaction(async client => {

        const { source, destination } = await lockAccounts(
            client,
            userId,
            data.source_account_id,
            data.destination_account_id
        );

        const duplicate = await client.query(
            `SELECT id FROM transactions
             WHERE user_id=$1 AND idempotency_key=$2`,
            [userId, data.key]
        );

        if (duplicate.rows.length) {
            fail('Transfer already recorded', 409);
        }

        if (data.has_fee) {

            const category = await client.query(
                `SELECT id FROM categories
                 WHERE user_id=$1
                   AND id=$2
                   AND category_type='EXPENSE'
                   AND status='ACTIVE'
                 FOR SHARE`,
                [userId, data.fee_category_id]
            );

            if (!category.rows.length) {
                fail('Invalid transfer fee category');
            }
        }

        await verifyAvailableBalance(
            client,
            userId,
            source.id,
            data.amount,
            data.fee_amount
        );

        if (
            review.preview ||
            review.confirmation !== undefined
        ) {
            const result = await client.query(
                `SELECT
                    s.current_balance::text AS source_before,

                    (
                        s.current_balance
                        - $4::numeric
                        - $5::numeric
                    )::text AS source_after,

                    d.current_balance::text AS destination_before,

                    (
                        d.current_balance + $4::numeric
                    )::text AS destination_after,

                    (
                        $4::numeric + $5::numeric
                    )::text AS total_deduction

                 FROM v_account_balances s

                 JOIN v_account_balances d
                   ON d.user_id = s.user_id

                 WHERE s.user_id = $1
                   AND s.account_id = $2
                   AND d.account_id = $3`,

                [
                    userId,
                    source.id,
                    destination.id,
                    data.amount,
                    data.fee_amount
                ]
            );

            if (result.rows.length !== 1) {
                fail('Balance unavailable', 409);
            }

            const snapshot = {
                ...data,
                source_account_name: source.name,
                destination_account_name: destination.name,
                currency: source.currency,
                ...result.rows[0]
            };

            // Preview without posting transactions
            if (review.preview) {
                return snapshot;
            }

            // Reject outdated or altered confirmations
            if (!isDeepStrictEqual(
                snapshot,
                review.confirmation
            )) {
                fail(
                    'Transfer changed. Review the current amounts again.',
                    409
                );
            }
        }

        const transfer = await insertTransaction(client, userId, {
            type: 'TRANSFER',
            amount: data.amount,
            currency: source.currency,
            description: data.description,
            occurred_at: data.occurred_at,
            key: data.key
        });

        await insertTransferEntries(
            client,
            userId,
            transfer.id,
            source.id,
            destination.id,
            data.amount,
            source.currency
        );

        let fee = null;

        // Transfer fees are separate expenses
        if (data.has_fee) {

            fee = await insertTransaction(client, userId, {
                type: 'EXPENSE',
                category_id: data.fee_category_id,
                amount: data.fee_amount,
                currency: source.currency,
                description: 'Transfer fee',
                occurred_at: data.occurred_at,
                key: `transfer-fee:${transfer.id}`
            });

            await client.query(
                `INSERT INTO transaction_entries (
                    user_id, transaction_id, account_id,
                    signed_amount, currency
                 )
                 VALUES ($1,$2,$3,-$4::numeric,$5)`,
                [
                    userId,
                    fee.id,
                    source.id,
                    fee.amount,
                    source.currency
                ]
            );

            await audit(client, userId, 'CREATE', 'EXPENSE', {
                ...fee,
                account_id: source.id,
                transfer_id: transfer.id
            });
        }

        const output = {
            ...transfer,
            source_account_id: source.id,
            source_account_name: source.name,
            destination_account_id: destination.id,
            destination_account_name: destination.name,
            fee_amount: fee?.amount ?? '0.0000',
            fee_transaction_id: fee?.id ?? null
        };

        await audit(client, userId, 'CREATE', 'TRANSFER', output);

        return output;
    });
};

// Retrieve transfer history and individual transfer
export const findTransfers = async (
    userId,
    transferId = null,
    limit = 50,
    offset = 0
) => {

    const result = await pool.query(
        `SELECT
            t.id,
            t.amount,
            t.currency,
            t.description,
            source.account_id AS source_account_id,
            sa.name AS source_account_name,
            destination.account_id AS destination_account_id,
            da.name AS destination_account_name,
            TO_CHAR(t.transaction_date,'YYYY-MM-DD')
                AS transaction_date,
            t.transaction_time,
            t.transaction_timezone,
            t.occurred_at,
            t.recorded_at,
            CASE
                WHEN reversal.id IS NOT NULL THEN 'REVERSED'
                ELSE t.status
            END AS status,
            reversal.id AS reversal_id,
            fee.id AS fee_transaction_id,
            COALESCE(fee.amount,0)::numeric(19,4) AS fee_amount,
            fee_reversal.id IS NOT NULL AS fee_reversed
         FROM transactions t

         JOIN transaction_entries source
           ON source.user_id=t.user_id
          AND source.transaction_id=t.id
          AND source.signed_amount<0

         JOIN transaction_entries destination
           ON destination.user_id=t.user_id
          AND destination.transaction_id=t.id
          AND destination.signed_amount>0

         JOIN accounts sa
           ON sa.user_id=t.user_id
          AND sa.id=source.account_id

         JOIN accounts da
           ON da.user_id=t.user_id
          AND da.id=destination.account_id

         LEFT JOIN transactions reversal
           ON reversal.user_id=t.user_id
          AND reversal.reversal_of_id=t.id
          AND reversal.status='POSTED'

         LEFT JOIN transactions fee
           ON fee.user_id=t.user_id
          AND fee.idempotency_key='transfer-fee:' || t.id::text
          AND fee.transaction_type='EXPENSE'

         LEFT JOIN transactions fee_reversal
           ON fee_reversal.user_id=fee.user_id
          AND fee_reversal.reversal_of_id=fee.id
          AND fee_reversal.status='POSTED'

         WHERE t.user_id=$1
           AND t.transaction_type='TRANSFER'
           AND ($2::uuid IS NULL OR t.id=$2)

         ORDER BY t.transaction_date DESC,
                  t.transaction_time DESC NULLS LAST,
                  t.recorded_at DESC,t.id DESC

         LIMIT $3 OFFSET $4`,
        [userId, transferId, limit, offset]
    );

    if (transferId && !result.rows.length) {
        fail('Transfer not found', 404);
    }

    return transferId ? result.rows[0] : result.rows;
};

// Reverse a transfer without modifying original history
export const reverseTransferRecord = async (
    userId, transferId, reason, key
) => {

    return transaction(async client => {

        const result = await client.query(
            `SELECT
                t.id, t.amount, t.currency,
                s.account_id AS source_id,
                d.account_id AS destination_id
             FROM transactions t

             JOIN transaction_entries s
               ON s.user_id=t.user_id
              AND s.transaction_id=t.id
              AND s.signed_amount=-t.amount
              AND s.currency=t.currency

             JOIN transaction_entries d
               ON d.user_id=t.user_id
              AND d.transaction_id=t.id
              AND d.signed_amount=t.amount
              AND d.currency=t.currency

             WHERE t.user_id=$1
               AND t.id=$2
               AND t.transaction_type='TRANSFER'
               AND t.status='POSTED'
               AND (
                   SELECT COUNT(*) FROM transaction_entries x
                   WHERE x.user_id=t.user_id
                     AND x.transaction_id=t.id
               )=2`,
            [userId, transferId]
        );

        if (!result.rows.length) {
            fail('Transfer not found', 404);
        }

        const original = result.rows[0];

        const { source, destination } = await lockAccounts(
            client,
            userId,
            original.destination_id,
            original.source_id
        );

        if (source.currency !== original.currency) {
            fail('Transfer currency mismatch', 409);
        }

        // Lock original transfer after account locks
        const locked = await client.query(
            `SELECT id FROM transactions
             WHERE user_id=$1 AND id=$2 AND status='POSTED'
             FOR UPDATE`,
            [userId, transferId]
        );

        if (!locked.rows.length) {
            fail('Transfer unavailable', 409);
        }

        const check = await client.query(
            `SELECT
                EXISTS (
                    SELECT 1 FROM transactions
                    WHERE user_id=$1 AND reversal_of_id=$2
                ) AS reversed,

                EXISTS (
                    SELECT 1 FROM envelope_allocations
                    WHERE user_id=$1 AND transaction_id=$2
                ) AS allocated`,
            [userId, transferId]
        );

        if (check.rows[0].reversed) {
            fail('Transfer already reversed', 409);
        }

        if (check.rows[0].allocated) {
            fail('Transfer has linked envelope allocations', 409);
        }

        await verifyAvailableBalance(
            client, userId, source.id, original.amount, '0'
        );

        const reversal = await insertTransaction(client, userId, {
            type: 'REVERSAL',
            amount: original.amount,
            currency: original.currency,
            description: reason,
            occurred_at: new Date().toISOString(),
            key,
            reversal_of_id: transferId
        });

        await insertTransferEntries(
            client,
            userId,
            reversal.id,
            source.id,
            destination.id,
            original.amount,
            original.currency
        );

        const output = {
            ...reversal,
            source_account_id: source.id,
            destination_account_id: destination.id
        };

        await audit(client, userId, 'REVERSE', 'TRANSFER', output);

        return output;
    });
};
