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
            fail('Binder or envelope already exists', 409);
        }

        throw error;

    } finally {
        client.release();
    }
}

// Create a binder linked to an active cash account
export const insertBinder = async (userId, data) => {
    return transaction(async client => {

        const account = await client.query(
            `SELECT id
             FROM accounts
             WHERE user_id=$1
               AND id=$2
               AND money_type_id=1
               AND status='ACTIVE'
             FOR UPDATE`,
            [userId, data.account_id]
        );

        if (!account.rows.length) {
            fail('An active cash account is required');
        }

        const result = await client.query(
            `INSERT INTO money_binders (
                user_id, account_id, name, description
             )
             VALUES ($1,$2,$3,$4)
             RETURNING id, account_id, name,
                description, status, created_at`,
            [
                userId,
                data.account_id,
                data.name,
                data.description
            ]
        );

        return result.rows[0];
    });
};

// Retrieve binders and available cash
export const findBinders = async (userId, binderId = null) => {

    const result = await pool.query(
        `SELECT
            b.id,
            b.name,
            b.description,
            b.account_id,
            b.status,
            a.name AS account_name,
            a.currency,
            v.current_balance AS cash_balance,
            r.reserved_balance,
            v.current_balance - r.reserved_balance
                AS available_balance,
            r.envelope_count
         FROM money_binders b

         JOIN accounts a
           ON a.user_id=b.user_id
          AND a.id=b.account_id

         JOIN v_account_balances v
           ON v.user_id=b.user_id
          AND v.account_id=b.account_id

         CROSS JOIN LATERAL (
            SELECT
                COALESCE(SUM(ev.reserved_balance),0)
                    AS reserved_balance,
                COUNT(*)::int AS envelope_count
            FROM envelopes e
            LEFT JOIN v_envelope_balances ev
              ON ev.user_id=e.user_id
             AND ev.envelope_id=e.id
            WHERE e.user_id=b.user_id
              AND e.money_binder_id=b.id
         ) r

         WHERE b.user_id=$1
           AND b.status='ACTIVE'
           AND a.status='ACTIVE'
           AND ($2::uuid IS NULL OR b.id=$2)

         ORDER BY b.name,b.id`,
        [userId, binderId]
    );

    if (binderId && !result.rows.length) {
        fail('Money binder not found', 404);
    }

    return binderId ? result.rows[0] : result.rows;
};

// Create an envelope inside a binder
export const insertEnvelope = async (userId, binderId, data) => {
    return transaction(async client => {

        const binder = await client.query(
            `SELECT b.id
             FROM money_binders b
             JOIN accounts a
               ON a.user_id=b.user_id
              AND a.id=b.account_id
             WHERE b.user_id=$1
               AND b.id=$2
               AND b.status='ACTIVE'
               AND a.status='ACTIVE'
             FOR SHARE OF b,a`,
            [userId, binderId]
        );

        if (!binder.rows.length) {
            fail('Money binder not found', 404);
        }

        const result = await client.query(
            `INSERT INTO envelopes (
                user_id, money_binder_id, name,
                description, allocation_period,
                target_amount, carry_forward
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             RETURNING id, money_binder_id, name,
                description, allocation_period,
                target_amount, carry_forward,
                status, created_at`,
            [
                userId,
                binderId,
                data.name,
                data.description,
                data.allocation_period,
                data.target_amount,
                data.carry_forward
            ]
        );

        return result.rows[0];
    });
};

// Retrieve envelopes
export const findEnvelopes = async (userId, binderId) => {

    await findBinders(userId, binderId);

    const result = await pool.query(
        `SELECT
            e.id,
            e.money_binder_id,
            e.name,
            e.description,
            e.allocation_period,
            e.target_amount,
            e.carry_forward,
            e.status,
            COALESCE(v.reserved_balance,0)
                AS reserved_balance
         FROM envelopes e
         LEFT JOIN v_envelope_balances v
           ON v.user_id=e.user_id
          AND v.envelope_id=e.id
         WHERE e.user_id=$1
           AND e.money_binder_id=$2
           AND e.status='ACTIVE'
         ORDER BY e.name,e.id`,
        [userId, binderId]
    );

    return result.rows;
};

// Shared reservation logic for manual and payday allocations
export const reserveEnvelope = async (
    client,
    userId,
    envelopeId,
    amount,
    type,
    description = null,
    payday = null
) => {

    // Lock the cash account to serialize reservations
    const target = await client.query(
        `SELECT
            e.id,
            b.id AS binder_id,
            a.id AS account_id,
            a.currency
         FROM envelopes e
         JOIN money_binders b
           ON b.user_id=e.user_id
          AND b.id=e.money_binder_id
         JOIN accounts a
           ON a.user_id=b.user_id
          AND a.id=b.account_id
         WHERE e.user_id=$1
           AND e.id=$2
           AND e.status='ACTIVE'
           AND b.status='ACTIVE'
           AND a.status='ACTIVE'
           AND a.money_type_id=1
         FOR UPDATE OF a
         FOR SHARE OF b,e`,
        [userId, envelopeId]
    );

    if (!target.rows.length) {
        fail('Active envelope not found', 404);
    }

    const envelope = target.rows[0];

    let transactionId = null;

    if (payday) {

        if (payday.currency !== envelope.currency) {
            fail('Currency mismatch');
        }

        if (payday.receiving_account_id === envelope.account_id) {

            if (payday.transfer_id != null) {
                fail('Transfer ID is unnecessary for this cash payday');
            }

            transactionId = payday.transaction_id;

        } else {

            if (!payday.transfer_id) {
                fail('Record a transfer to the binder cash account first', 409);
            }

            const transfer = await client.query(
                `SELECT t.id, t.amount
                 FROM transactions t
                 JOIN transaction_entries source
                   ON source.user_id=t.user_id
                  AND source.transaction_id=t.id
                 JOIN transaction_entries destination
                   ON destination.user_id=t.user_id
                  AND destination.transaction_id=t.id
                 WHERE t.user_id=$1
                   AND t.id=$2
                   AND t.transaction_type='TRANSFER'
                   AND t.status='POSTED'
                   AND t.currency=$5
                   AND source.account_id=$3
                   AND destination.account_id=$4
                   AND source.signed_amount=-t.amount
                   AND destination.signed_amount=t.amount
                   AND source.currency=t.currency
                   AND destination.currency=t.currency
                   AND t.recorded_at >= $6
                   AND (
                       SELECT COUNT(*)
                       FROM transaction_entries x
                       WHERE x.user_id=t.user_id
                         AND x.transaction_id=t.id
                   )=2
                 FOR UPDATE OF t`,
                [
                    userId,
                    payday.transfer_id,
                    payday.receiving_account_id,
                    envelope.account_id,
                    payday.currency,
                    payday.created_at
                ]
            );

            if (!transfer.rows.length) {
                fail('Invalid or unavailable cash transfer', 409);
            }

            const reversalCheck = await client.query(
                `SELECT id FROM transactions
                 WHERE user_id=$1
                   AND reversal_of_id=$2
                   AND status='POSTED'`,
                [userId, payday.transfer_id]
            );

            if (reversalCheck.rows.length) {
                fail('Reversed transfer cannot fund an envelope', 409);
            }

            const capacity = await client.query(
                `SELECT COALESCE(SUM(amount),0) + $3::numeric
                    <= $4::numeric AS allowed
                 FROM envelope_allocations
                 WHERE user_id=$1
                   AND transaction_id=$2
                   AND allocation_type='ALLOCATE'`,
                [
                    userId,
                    payday.transfer_id,
                    amount,
                    transfer.rows[0].amount
                ]
            );

            if (!capacity.rows[0].allowed) {
                fail('Allocation exceeds transferred amount', 409);
            }

            transactionId = payday.transfer_id;
        }
    }

    // Check cash and reservation balances
    const balances = await client.query(
        `SELECT
            v.current_balance -
                COALESCE((
                    SELECT SUM(reserved_balance)
                    FROM v_envelope_balances
                    WHERE user_id=$1
                      AND money_binder_id=$3
                ),0) >= $5::numeric AS can_allocate,

            COALESCE((
                SELECT reserved_balance
                FROM v_envelope_balances
                WHERE user_id=$1
                  AND envelope_id=$4
            ),0) >= $5::numeric AS can_release

         FROM v_account_balances v
         WHERE v.user_id=$1
           AND v.account_id=$2`,
        [
            userId,
            envelope.account_id,
            envelope.binder_id,
            envelopeId,
            amount
        ]
    );

    if (!balances.rows.length) {
        fail('Account balance unavailable', 409);
    }

    if (type === 'ALLOCATE' && !balances.rows[0].can_allocate) {
        fail('Insufficient unreserved cash', 409);
    }

    if (type === 'RELEASE' && !balances.rows[0].can_release) {
        fail('Insufficient envelope balance', 409);
    }

    const result = await client.query(
        `INSERT INTO envelope_allocations (
            user_id, envelope_id, allocation_type,
            amount, transaction_id, description
         )
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, envelope_id, allocation_type,
            amount, transaction_id, description, created_at`,
        [
            userId,
            envelopeId,
            type,
            amount,
            transactionId,
            description
        ]
    );

    const movement = result.rows[0];

    await client.query(
        `INSERT INTO audit_logs (
            user_id, action, entity_type, entity_id, new_data
         )
         VALUES ($1,$2,'ENVELOPE_ALLOCATION',$3,$4::jsonb)`,
        [
            userId,
            type,
            movement.id,
            JSON.stringify({
                ...movement,
                payday_allocation_id: payday?.allocation_id ?? null
            })
        ]
    );

    return movement;
};

export const changeReservation = async (
    userId, envelopeId, amount, type, description
) => {
    return transaction(client =>
        reserveEnvelope(
            client, userId, envelopeId,
            amount, type, description
        )
    );
};

// Retrieve envelope allocation history
export const findEnvelopeHistory = async (userId, envelopeId) => {

    const envelope = await pool.query(
        `SELECT id FROM envelopes
         WHERE user_id=$1 AND id=$2`,
        [userId, envelopeId]
    );

    if (!envelope.rows.length) {
        fail('Envelope not found', 404);
    }

    const result = await pool.query(
        `SELECT
            ea.id,
            ea.envelope_id,
            ea.allocation_type,
            ea.amount,
            ea.transaction_id,
            ea.description,
            ea.created_at,
            t.status AS transaction_status
         FROM envelope_allocations ea
         LEFT JOIN transactions t
           ON t.user_id=ea.user_id
          AND t.id=ea.transaction_id
         WHERE ea.user_id=$1
           AND ea.envelope_id=$2
         ORDER BY ea.created_at DESC,ea.id DESC`,
        [userId, envelopeId]
    );

    return result.rows;
};


// Ensure cash accounts have corresponding money binders.
// This function must run inside a database transaction.
export async function ensureCashBinders(client, userId) {

    // Serialize provisioning for this user.
    const owner = await client.query(
        `SELECT id
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [userId]
    );

    if (!owner.rowCount) {
        fail('User not found', 404);
    }

    // Find existing active cash accounts.
    let cash = await client.query(
        `SELECT id, name, currency
         FROM accounts
         WHERE user_id = $1
           AND money_type_id = 1
           AND status = 'ACTIVE'
         ORDER BY created_at, id
         FOR UPDATE`,
        [userId]
    );

    // Create a default cash account only when none exists.
    if (!cash.rowCount) {

        const availableName = await client.query(
            `SELECT candidate
             FROM (
                SELECT
                    n,
                    CASE
                        WHEN n = 1 THEN 'Money Binder'
                        ELSE 'Money Binder ' || n::text
                    END AS candidate
                FROM generate_series(1, 1000) AS n
             ) names
             WHERE NOT EXISTS (
                SELECT 1
                FROM accounts a
                WHERE a.user_id = $1
                  AND LOWER(TRIM(a.name)) =
                      LOWER(names.candidate)
             )
             ORDER BY n
             LIMIT 1`,
            [userId]
        );

        if (!availableName.rowCount) {
            fail('Unable to assign a default binder name', 409);
        }

        cash = await client.query(
            `INSERT INTO accounts (
                user_id,
                money_type_id,
                name,
                currency,
                opening_balance,
                opening_balance_date
             )
             VALUES (
                $1,
                1,
                $2,
                COALESCE(
                    (
                        SELECT currency
                        FROM user_settings
                        WHERE user_id = $1
                    ),
                    'TZS'
                ),
                0,
                CURRENT_DATE
             )
             RETURNING id, name, currency`,
            [userId, availableName.rows[0].candidate]
        );
    }

    let linked = 0;

    // Preserve existing binders and financial history.
    for (const account of cash.rows) {

        const result = await client.query(
            `INSERT INTO money_binders (
                user_id,
                account_id,
                name
             )
             VALUES ($1, $2, $3)
             ON CONFLICT (account_id)
             DO NOTHING
             RETURNING id`,
            [userId, account.id, account.name]
        );

        linked += result.rowCount;
    }

    // Report active binders only.
    const result = await client.query(
        `SELECT
            b.id,
            b.account_id,
            b.name,
            a.currency,
            v.current_balance AS cash_balance
         FROM money_binders b

         JOIN accounts a
           ON a.user_id = b.user_id
          AND a.id = b.account_id

         JOIN v_account_balances v
           ON v.user_id = a.user_id
          AND v.account_id = a.id

         WHERE b.user_id = $1
           AND b.status = 'ACTIVE'
           AND a.status = 'ACTIVE'

         ORDER BY a.created_at, a.id`,
        [userId]
    );

    return {
        linked_count: linked,
        binders: result.rows
    };
}

// Provision binders for an existing user.
export const provisionCashBinders = async (userId) => {
    return transaction(
        client => ensureCashBinders(client, userId)
    );
};

// Create multiple envelopes atomically.
export const insertManyEnvelopes = async (
    userId,
    binderId,
    names
) => {

    return transaction(async client => {

        const binder = await client.query(
            `SELECT b.id
             FROM money_binders b

             JOIN accounts a
               ON a.user_id = b.user_id
              AND a.id = b.account_id

             WHERE b.user_id = $1
               AND b.id = $2
               AND b.status = 'ACTIVE'
               AND a.status = 'ACTIVE'
               AND a.money_type_id = 1

             FOR UPDATE OF b`,
            [userId, binderId]
        );

        if (!binder.rowCount) {
            fail('Money binder not found', 404);
        }

        // Compare with existing envelope names.
        const duplicates = await client.query(
            `SELECT name
             FROM envelopes
             WHERE user_id = $1
               AND money_binder_id = $2
               AND LOWER(TRIM(name)) IN (
                   SELECT LOWER(TRIM(value))
                   FROM unnest($3::text[]) AS value
               )`,
            [userId, binderId, names]
        );

        if (duplicates.rowCount) {
            fail(
                'Envelope already exists: ' +
                duplicates.rows.map(row => row.name).join(', '),
                409
            );
        }

        // One INSERT for every submitted envelope.
        const result = await client.query(
            `INSERT INTO envelopes (
                user_id,
                money_binder_id,
                name,
                allocation_period,
                carry_forward
             )
             SELECT
                $1,
                $2,
                value,
                'MONTHLY',
                TRUE
             FROM unnest($3::text[]) AS value

             RETURNING
                id,
                money_binder_id,
                name,
                allocation_period,
                carry_forward,
                status,
                created_at`,
            [userId, binderId, names]
        );

        return {
            created_count: result.rowCount,
            envelopes: result.rows
        };
    });
};
