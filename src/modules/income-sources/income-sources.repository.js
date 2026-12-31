import { pool } from '../../config/database.js';

export function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

// Execute database operations atomically
async function transaction(callback) {

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const result = await callback(client);

        await client.query('COMMIT');

        return result;

    } catch (error) {

        await client.query('ROLLBACK').catch(() => {});

        if (
            error.code === '23505' &&
            error.constraint === 'uq_income_sources_user_name'
        ) {
            fail('Income source name already exists', 409);
        }

        throw error;

    } finally {
        client.release();
    }
}

// Record income source changes
async function audit(client, userId, action, previous, current) {

    await client.query(
        `INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            previous_data,
            new_data
         )
         VALUES ($1,$2,'INCOME_SOURCE',$3,$4::jsonb,$5::jsonb)`,
        [
            userId,
            action,
            current.id,
            previous ? JSON.stringify(previous) : null,
            JSON.stringify(current)
        ]
    );
}

// Retrieve and lock an income source
async function lockSource(client, userId, sourceId) {

    const result = await client.query(
        `SELECT id, name, description, status,
                created_at, updated_at
         FROM income_sources
         WHERE user_id=$1 AND id=$2
         FOR UPDATE`,
        [userId, sourceId]
    );

    if (!result.rows.length) {
        fail('Income source not found', 404);
    }

    return result.rows[0];
}

// Create income source
export const insertIncomeSource = async (userId, data) => {

    return transaction(async client => {

        const result = await client.query(
            `INSERT INTO income_sources (
                user_id, name, description
             )
             VALUES ($1,$2,$3)
             RETURNING id, name, description,
                       status, created_at, updated_at`,
            [userId, data.name, data.description]
        );

        const source = result.rows[0];

        await audit(client, userId, 'CREATE', null, source);

        return source;
    });
};

// Retrieve income sources
export const findIncomeSources = async (userId, status) => {

    const result = await pool.query(
        `SELECT
            id,
            name,
            description,
            status,
            created_at,
            updated_at
         FROM income_sources
         WHERE user_id=$1
           AND ($2::text='ALL' OR status=$2)
         ORDER BY LOWER(name),id`,
        [userId, status]
    );

    return result.rows;
};

// Retrieve individual income source
export const findIncomeSourceById = async (userId, sourceId) => {

    const result = await pool.query(
        `SELECT
            id,
            name,
            description,
            status,
            created_at,
            updated_at
         FROM income_sources
         WHERE user_id=$1 AND id=$2`,
        [userId, sourceId]
    );

    if (!result.rows.length) {
        fail('Income source not found', 404);
    }

    return result.rows[0];
};

// Update existing source
export const updateIncomeSource = async (
    userId, sourceId, data
) => {

    return transaction(async client => {

        const existing = await lockSource(
            client, userId, sourceId
        );

        if (existing.status !== 'ACTIVE') {
            fail('Archived income sources cannot be edited', 409);
        }

        const result = await client.query(
            `UPDATE income_sources
             SET name=$3,
                 description=$4,
                 updated_at=NOW()
             WHERE user_id=$1 AND id=$2
             RETURNING id, name, description,
                       status, created_at, updated_at`,
            [
                userId,
                sourceId,
                data.name ?? existing.name,
                Object.hasOwn(data, 'description')
                    ? data.description
                    : existing.description
            ]
        );

        const updated = result.rows[0];

        await audit(client, userId, 'UPDATE', existing, updated);

        return updated;
    });
};

// Archive or restore income source
export const changeIncomeSourceStatus = async (
    userId, sourceId, status
) => {

    return transaction(async client => {

        const existing = await lockSource(
            client, userId, sourceId
        );

        if (existing.status === status) {
            fail(
                status === 'ACTIVE'
                    ? 'Income source already active'
                    : 'Income source already archived',
                409
            );
        }

        // Protect pending expected income
        if (status === 'ARCHIVED') {

            const pending = await client.query(
                `SELECT EXISTS (
                    SELECT 1
                    FROM expected_incomes
                    WHERE user_id=$1
                      AND income_source_id=$2
                      AND status IN (
                          'EXPECTED',
                          'PARTIALLY_RECEIVED'
                      )
                ) AS has_pending`,
                [userId, sourceId]
            );

            if (pending.rows[0].has_pending) {
                fail(
                    'Resolve pending expected income before archiving',
                    409
                );
            }
        }

        const result = await client.query(
            `UPDATE income_sources
             SET status=$3,
                 updated_at=NOW()
             WHERE user_id=$1 AND id=$2
             RETURNING id, name, description,
                       status, created_at, updated_at`,
            [userId, sourceId, status]
        );

        const updated = result.rows[0];

        await audit(
            client,
            userId,
            status === 'ACTIVE' ? 'RESTORE' : 'ARCHIVE',
            existing,
            updated
        );

        return updated;
    });
};
