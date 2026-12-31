
import { pool } from '../../config/database.js';

// Retrieve authenticated user's income categories
export const findIncomeCategories = async (userId) => {

    const result = await pool.query(
        `SELECT id, name, description
         FROM categories
         WHERE user_id = $1
         AND category_type = 'INCOME'
         AND status = 'ACTIVE'
         ORDER BY name`,
        [userId]
    );

    return result.rows;
};

// Record received income
export const createPayday = async (userId, data) => {

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        // Lock and verify receiving account
        const accountResult = await client.query(
            `SELECT id, currency, status
             FROM accounts
             WHERE user_id = $1 AND id = $2
             FOR UPDATE`,
            [userId, data.receiving_account_id]
        );

        const account = accountResult.rows[0];

        if (!account) {
            const error = new Error('Receiving account not found');
            error.statusCode = 404;
            throw error;
        }

        if (account.status !== 'ACTIVE') {
            const error = new Error('Receiving account is archived');
            error.statusCode = 409;
            throw error;
        }

        // Verify income category ownership
        const category = await client.query(
            `SELECT id
             FROM categories
             WHERE user_id = $1
             AND id = $2
             AND category_type = 'INCOME'
             AND status = 'ACTIVE'
             FOR SHARE`,
            [userId, data.category_id]
        );

        if (!category.rows.length) {
            const error = new Error('Invalid income category');
            error.statusCode = 400;
            throw error;
        }

        // Retrieve user timezone
        const settings = await client.query(
            'SELECT timezone FROM user_settings WHERE user_id = $1',
            [userId]
        );

        const timezone =
            settings.rows[0]?.timezone || 'Africa/Dar_es_Salaam';

        // Record financial transaction
        const transaction = await client.query(
            `INSERT INTO transactions (
                user_id,
                transaction_type,
                category_id,
                amount,
                currency,
                transaction_date,
                transaction_time,
                transaction_timezone,
                occurred_at,
                description,
                idempotency_key,
                status
            )
            VALUES (
                $1, 'INCOME', $2, $3, $4,
                ($5::timestamptz AT TIME ZONE $6)::date,
                ($5::timestamptz AT TIME ZONE $6)::time,
                $6, $5::timestamptz, $7, $8, 'POSTED'
            )
            RETURNING id`,
            [
                userId,
                data.category_id,
                data.amount,
                account.currency,
                data.received_at,
                timezone,
                data.description,
                data.idempotency_key
            ]
        );

        const transactionId = transaction.rows[0].id;

        // Credit the receiving account
        await client.query(
            `INSERT INTO transaction_entries (
                user_id,
                transaction_id,
                account_id,
                signed_amount,
                currency
            )
            VALUES ($1, $2, $3, $4, $5)`,
            [
                userId,
                transactionId,
                account.id,
                data.amount,
                account.currency
            ]
        );

        // Create independent Payday receipt
        const receipt = await client.query(
            `INSERT INTO income_receipts (
                user_id,
                transaction_id,
                receiving_account_id,
                received_amount,
                currency,
                received_at
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING
                id,
                transaction_id,
                receiving_account_id,
                received_amount,
                currency,
                received_at,
                created_at`,
            [
                userId,
                transactionId,
                account.id,
                data.amount,
                account.currency,
                data.received_at
            ]
        );

        const payday = receipt.rows[0];

        // Preserve Payday creation history
        await client.query(
            `INSERT INTO audit_logs (
                user_id,
                action,
                entity_type,
                entity_id,
                new_data
            )
            VALUES ($1, 'PAYDAY_CREATED', 'PAYDAY', $2, $3)`,
            [
                userId,
                payday.id,
                JSON.stringify(payday)
            ]
        );

        await client.query('COMMIT');

        return {
            ...payday,
            category_id: data.category_id,
            description: data.description,
            allocated_amount: '0.0000',
            unallocated_amount: payday.received_amount
        };

    } catch (error) {

        await client.query('ROLLBACK');

        // Prevent repeated transaction submission
        if (
            error.code === '23505' &&
            error.constraint === 'uq_transactions_idempotency'
        ) {
            const duplicate = new Error(
                'This Payday request has already been processed'
            );

            duplicate.statusCode = 409;
            throw duplicate;
        }

        throw error;

    } finally {
        client.release();
    }
};

// Retrieve Paydays and allocation balances
export const findPaydays = async (
    userId,
    paydayId = null
) => {

    const result = await pool.query(
        `SELECT
            ir.id,
            ir.transaction_id,
            ir.receiving_account_id,
            a.name AS receiving_account_name,
            t.category_id,
            c.name AS category_name,
            t.description,
            ir.received_amount,
            ir.currency,
            ir.received_at,
            ir.created_at,
            t.status,

            COALESCE(
                SUM(pa.amount), 0
            )::numeric(19,4) AS allocated_amount,

            (
                ir.received_amount -
                COALESCE(SUM(pa.amount), 0)
            )::numeric(19,4) AS unallocated_amount

        FROM income_receipts ir

        INNER JOIN accounts a
            ON a.id = ir.receiving_account_id
            AND a.user_id = ir.user_id

        INNER JOIN transactions t
            ON t.id = ir.transaction_id
            AND t.user_id = ir.user_id

        INNER JOIN categories c
            ON c.id = t.category_id
            AND c.user_id = ir.user_id

        LEFT JOIN payday_allocations pa
            ON pa.income_receipt_id = ir.id
            AND pa.user_id = ir.user_id

        WHERE ir.user_id = $1
        AND ($2::uuid IS NULL OR ir.id = $2)
        AND t.status = 'POSTED'

        GROUP BY
            ir.id,
            a.name,
            t.category_id,
            c.name,
            t.description,
            t.status

        ORDER BY ir.received_at DESC, ir.id DESC`,
        [userId, paydayId]
    );

    return result.rows;
};
