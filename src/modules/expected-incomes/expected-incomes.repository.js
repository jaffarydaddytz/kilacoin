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
        throw error;

    } finally {
        client.release();
    }
}

// Verify active income source ownership
async function verifySource(client, userId, sourceId) {

    const result = await client.query(
        `SELECT id
         FROM income_sources
         WHERE user_id=$1
           AND id=$2
           AND status='ACTIVE'
         FOR SHARE`,
        [userId, sourceId]
    );

    if (!result.rows.length) {
        fail('Invalid or archived income source');
    }
}

// Preserve expected income change history
async function audit(client, userId, action, previous, current) {

    await client.query(
        `INSERT INTO audit_logs (
            user_id, action, entity_type,
            entity_id, previous_data, new_data
         )
         VALUES ($1,$2,'EXPECTED_INCOME',$3,$4::jsonb,$5::jsonb)`,
        [
            userId,
            action,
            current.id,
            previous ? JSON.stringify(previous) : null,
            JSON.stringify(current)
        ]
    );
}

const returning = `
    id,
    income_source_id,
    expected_amount,
    currency,
    TO_CHAR(expected_date,'YYYY-MM-DD') AS expected_date,
    confidence,
    status,
    description,
    created_at,
    updated_at
`;

// Create expected income without moving money
export const insertExpectedIncome = async (userId, data) => {

    return transaction(async client => {

        await verifySource(client, userId, data.income_source_id);

        const result = await client.query(
            `INSERT INTO expected_incomes (
                user_id,
                income_source_id,
                expected_amount,
                currency,
                expected_date,
                confidence,
                description
             )
             VALUES (
                $1,$2,$3::numeric,
                COALESCE(
                    $4::varchar,
                    (SELECT currency FROM user_settings WHERE user_id=$1),
                    'TZS'
                ),
                $5::date,$6,$7
             )
             RETURNING ${returning}`,
            [
                userId,
                data.income_source_id,
                data.expected_amount,
                data.currency,
                data.expected_date,
                data.confidence,
                data.description
            ]
        );

        const income = result.rows[0];

        await audit(client, userId, 'CREATE', null, income);

        return income;
    });
};

// Retrieve expected incomes and receipt progress
export const findExpectedIncomes = async (
    userId, filters = {}, incomeId = null
) => {

    const result = await pool.query(
        `SELECT
            ei.id,
            ei.income_source_id,
            s.name AS income_source_name,
            ei.expected_amount,
            ei.currency,
            TO_CHAR(ei.expected_date,'YYYY-MM-DD') AS expected_date,
            ei.confidence,
            ei.status,
            ei.description,
            p.received_amount,
            p.remaining_expected_amount,
            CASE
                WHEN ei.status='CANCELLED' THEN FALSE
                WHEN ei.status='RECEIVED' THEN FALSE
                ELSE ei.expected_date <
                    (NOW() AT TIME ZONE COALESCE(
                        us.timezone,'Africa/Dar_es_Salaam'
                    ))::date
            END AS is_overdue,
            ei.created_at,
            ei.updated_at
         FROM expected_incomes ei

         JOIN income_sources s
           ON s.user_id=ei.user_id
          AND s.id=ei.income_source_id

         JOIN v_expected_income_progress p
           ON p.user_id=ei.user_id
          AND p.expected_income_id=ei.id

         LEFT JOIN user_settings us
           ON us.user_id=ei.user_id

         WHERE ei.user_id=$1
           AND ($2::uuid IS NULL OR ei.id=$2)
           AND ($3::text IS NULL OR ei.status=$3)
           AND ($4::uuid IS NULL OR ei.income_source_id=$4)
           AND ($5::date IS NULL OR ei.expected_date >= $5)
           AND ($6::date IS NULL OR ei.expected_date <= $6)
           AND ($7::text IS NULL OR ei.confidence=$7)

         ORDER BY ei.expected_date ASC,ei.id
         LIMIT $8 OFFSET $9`,
        [
            userId,
            incomeId,
            filters.status ?? null,
            filters.income_source_id ?? null,
            filters.from ?? null,
            filters.to ?? null,
            filters.confidence ?? null,
            filters.limit ?? 50,
            filters.offset ?? 0
        ]
    );

    if (incomeId && !result.rows.length) {
        fail('Expected income not found', 404);
    }

    return incomeId ? result.rows[0] : result.rows;
};

// Summary separated by currency
export const summarizeExpectedIncomes = async (userId, filters) => {

    const result = await pool.query(
        `SELECT
            ei.currency,
            COUNT(*)::int AS income_count,
            SUM(ei.expected_amount) AS total_expected,
            SUM(p.received_amount) AS total_received,
            SUM(GREATEST(p.remaining_expected_amount,0))
                AS total_remaining,

            COUNT(*) FILTER (
                WHERE ei.status='EXPECTED'
            )::int AS pending_count,

            COUNT(*) FILTER (
                WHERE ei.status='PARTIALLY_RECEIVED'
            )::int AS partially_received_count,

            COUNT(*) FILTER (
                WHERE ei.status='RECEIVED'
            )::int AS received_count,

            COALESCE(SUM(ei.expected_amount) FILTER (
                WHERE ei.confidence='CONFIRMED'
            ),0) AS confirmed_amount

         FROM expected_incomes ei

         JOIN v_expected_income_progress p
           ON p.user_id=ei.user_id
          AND p.expected_income_id=ei.id

         WHERE ei.user_id=$1
           AND ei.status <> 'CANCELLED'
           AND ($2::date IS NULL OR ei.expected_date >= $2)
           AND ($3::date IS NULL OR ei.expected_date <= $3)
           AND ($4::uuid IS NULL OR ei.income_source_id=$4)
           AND ($5::text IS NULL OR ei.confidence=$5)

         GROUP BY ei.currency
         ORDER BY ei.currency`,
        [
            userId,
            filters.from ?? null,
            filters.to ?? null,
            filters.income_source_id ?? null,
            filters.confidence ?? null
        ]
    );

    return result.rows;
};

// Lock an expected income before modification
async function lockExpectedIncome(client, userId, incomeId) {

    const result = await client.query(
        `SELECT ${returning}
         FROM expected_incomes
         WHERE user_id=$1 AND id=$2
         FOR UPDATE`,
        [userId, incomeId]
    );

    if (!result.rows.length) {
        fail('Expected income not found', 404);
    }

    const income = result.rows[0];

    if (income.status !== 'EXPECTED') {
        fail('Only pending expected income can be modified', 409);
    }

    const dependencies = await client.query(
        `SELECT
            EXISTS (
                SELECT 1 FROM income_receipts
                WHERE user_id=$1 AND expected_income_id=$2
            ) AS has_receipts,

            EXISTS (
                SELECT 1 FROM income_plans
                WHERE user_id=$1 AND expected_income_id=$2
            ) AS has_plans`,
        [userId, incomeId]
    );

    if (dependencies.rows[0].has_receipts) {
        fail('Expected income already has recorded receipts', 409);
    }

    if (dependencies.rows[0].has_plans) {
        fail('Expected income is linked to an income plan', 409);
    }

    return income;
}

// Update pending expected income
export const updateExpectedIncome = async (
    userId, incomeId, data
) => {

    return transaction(async client => {

        const existing = await lockExpectedIncome(
            client, userId, incomeId
        );

        const sourceId =
            data.income_source_id ?? existing.income_source_id;

        await verifySource(client, userId, sourceId);

        const result = await client.query(
            `UPDATE expected_incomes
             SET income_source_id=$3,
                 expected_amount=$4::numeric,
                 currency=$5,
                 expected_date=$6::date,
                 confidence=$7,
                 description=$8,
                 updated_at=NOW()
             WHERE user_id=$1 AND id=$2
             RETURNING ${returning}`,
            [
                userId,
                incomeId,
                sourceId,
                data.expected_amount ?? existing.expected_amount,
                data.currency ?? existing.currency,
                data.expected_date ?? existing.expected_date,
                data.confidence ?? existing.confidence,
                Object.hasOwn(data,'description')
                    ? data.description
                    : existing.description
            ]
        );

        const updated = result.rows[0];

        await audit(client, userId, 'UPDATE', existing, updated);

        return updated;
    });
};

// Cancel without deleting history
export const cancelExpectedIncome = async (userId, incomeId) => {

    return transaction(async client => {

        const existing = await lockExpectedIncome(
            client, userId, incomeId
        );

        const result = await client.query(
            `UPDATE expected_incomes
             SET status='CANCELLED',
                 updated_at=NOW()
             WHERE user_id=$1 AND id=$2
             RETURNING ${returning}`,
            [userId, incomeId]
        );

        const cancelled = result.rows[0];

        await audit(client, userId, 'CANCEL', existing, cancelled);

        return cancelled;
    });
};
