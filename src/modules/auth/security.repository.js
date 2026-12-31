import { pool } from '../../config/database.js';

export function securityError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

export async function transaction(callback) {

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

function tokenTable(type) {

    if (type === 'reset') {
        return 'password_reset_tokens';
    }

    if (type === 'verify') {
        return 'email_verification_tokens';
    }

    throw new Error('Unsupported token type');
}

export async function issueToken(type, identifier, hash) {

    const table = tokenTable(type);

    return transaction(async client => {

        const result = await client.query(
            `SELECT id, email, email_verified_at
             FROM users
             WHERE ${type === 'reset'
                 ? 'LOWER(email) = LOWER($1)'
                 : 'id = $1'}
               AND status = 'ACTIVE'
             FOR UPDATE`,
            [identifier]
        );

        const user = result.rows[0];

        if (!user) return null;

        if (type === 'verify' && user.email_verified_at) {
            return null;
        }

        const recent = await client.query(
            `SELECT id
             FROM ${table}
             WHERE user_id = $1
               AND created_at > clock_timestamp() - INTERVAL '60 seconds'
             LIMIT 1`,
            [user.id]
        );

        if (recent.rowCount) return null;

        const lifetime = type === 'reset'
            ? '15 minutes'
            : '24 hours';

        await client.query(
            `INSERT INTO ${table}
                (user_id, token_hash, expires_at)
             VALUES (
                $1, $2, clock_timestamp() + $3::interval
             )`,
            [user.id, hash, lifetime]
        );

        return user.email;
    });
}

export async function invalidateToken(type, hash) {

    const table = tokenTable(type);

    await pool.query(
        `UPDATE ${table}
         SET used_at = clock_timestamp()
         WHERE token_hash = $1 AND used_at IS NULL`,
        [hash]
    );
}

export async function consumeToken(client, type, hash) {

    const table = tokenTable(type);

    const result = await client.query(
        `SELECT u.id, u.password_hash, u.email_verified_at
         FROM users u
         JOIN ${table} t ON t.user_id = u.id
         WHERE t.token_hash = $1
           AND u.status = 'ACTIVE'
         FOR UPDATE OF u`,
        [hash]
    );

    const user = result.rows[0];

    if (!user) {
        throw securityError('Invalid or expired token');
    }

    const consumed = await client.query(
        `UPDATE ${table}
         SET used_at = clock_timestamp()
         WHERE token_hash = $1
           AND user_id = $2
           AND used_at IS NULL
           AND expires_at > clock_timestamp()
         RETURNING id`,
        [hash, user.id]
    );

    if (!consumed.rowCount) {
        throw securityError('Invalid or expired token');
    }

    await client.query(
        `UPDATE ${table}
         SET used_at = clock_timestamp()
         WHERE user_id = $1 AND used_at IS NULL`,
        [user.id]
    );

    return user;
}

export async function revokeAll(client, userId) {

    const result = await client.query(
        `UPDATE user_sessions
         SET revoked_at = clock_timestamp()
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [userId]
    );

    return result.rowCount;
}

export async function savePassword(client, userId, hash) {

    await client.query(
        `UPDATE users
         SET password_hash = $1,
             updated_at = clock_timestamp()
         WHERE id = $2`,
        [hash, userId]
    );

    await client.query(
        `UPDATE password_reset_tokens
         SET used_at = clock_timestamp()
         WHERE user_id = $1 AND used_at IS NULL`,
        [userId]
    );

    await revokeAll(client, userId);
}

export async function lockUser(client, userId, sessionId) {

    const result = await client.query(
        `SELECT id, password_hash
         FROM users
         WHERE id = $1 AND status = 'ACTIVE'
         FOR UPDATE`,
        [userId]
    );

    if (!result.rowCount) {
        throw securityError('Invalid session', 401);
    }

    const session = await client.query(
        `SELECT id
         FROM user_sessions
         WHERE id = $1
           AND user_id = $2
           AND revoked_at IS NULL
           AND expires_at > clock_timestamp()
         FOR UPDATE`,
        [sessionId, userId]
    );

    if (!session.rowCount) {
        throw securityError('Invalid session', 401);
    }

    return result.rows[0];
}
