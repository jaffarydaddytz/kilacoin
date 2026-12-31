import { pool } from '../../config/database.js';

export function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

export function uuid(value) {
    if (
        typeof value !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ) {
        fail('Invalid UUID');
    }

    return value.toLowerCase();
}

export function text(value, max = 150) {
    if (
        typeof value !== 'string' ||
        !value.trim() ||
        value.trim().length > max ||
        value.includes('\0')
    ) {
        fail('Invalid text value');
    }

    return value.trim();
}

export function optionalText(value) {
    return value == null || value === ''
        ? null
        : text(value, 2000);
}

export function amount(value, allowZero = false) {

    if (
        typeof value !== 'string' &&
        !Number.isSafeInteger(value)
    ) {
        fail('Invalid monetary amount');
    }

    const result = String(value);

    if (
        !/^\d{1,15}(\.\d{1,4})?$/.test(result) ||
        (!allowZero && !/[1-9]/.test(result))
    ) {
        fail('Invalid monetary amount');
    }

    return result;
}

export function date(value) {

    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        value.startsWith('0000')
    ) {
        fail('Use YYYY-MM-DD');
    }

    const parsed = new Date(value + 'T00:00:00Z');

    if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0,10) !== value
    ) {
        fail('Invalid calendar date');
    }

    return value;
}

export function currency(value = 'TZS') {
    if (
        typeof value !== 'string' ||
        !/^[A-Za-z]{3}$/.test(value)
    ) {
        fail('Invalid currency');
    }

    return value.toUpperCase();
}

export function choice(value, allowed) {
    if (!allowed.includes(value)) {
        fail('Invalid selection');
    }

    return value;
}

export function priority(value = 100) {
    if (!Number.isInteger(value) || value < 0 || value > 32767) {
        fail('Invalid priority');
    }

    return value;
}

export function body(data, allowed) {

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('Invalid request body');
    }

    if (Object.keys(data).some(key => !allowed.includes(key))) {
        fail('Unsupported request field');
    }

    return data;
}

export async function rows(client, sql, values = []) {
    return (await client.query(sql, values)).rows;
}

export async function one(client, sql, values = []) {
    const result = await rows(client, sql, values);

    if (!result.length) {
        fail('Record not found', 404);
    }

    return result[0];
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

        if (error.code === '23505') {
            fail('Duplicate record or operation', 409);
        }

        if (['23503','23514','22003','22007','22008','22001'].includes(error.code)) {
            fail('Invalid financial information');
        }

        throw error;

    } finally {
        client.release();
    }
}

export async function audit(
    client, userId, entity, action, record, previous = null
) {

    await client.query(
        `INSERT INTO audit_logs (
            user_id, action, entity_type,
            entity_id, previous_data, new_data
         )
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
        [
            userId,
            action,
            entity,
            record.id ?? userId,
            previous ? JSON.stringify(previous) : null,
            JSON.stringify(record)
        ]
    );

    return record;
}

export async function account(client, userId, accountId) {

    return one(client,
        `SELECT id, name, currency, status
         FROM accounts
         WHERE user_id=$1 AND id=$2
           AND status='ACTIVE'
         FOR UPDATE`,
        [userId, uuid(accountId)]
    );
}

export async function available(client, userId, accountId, value) {

    const result = await one(client,
        `SELECT
            a.current_balance - COALESCE((
                SELECT SUM(v.reserved_balance)
                FROM v_envelope_balances v
                JOIN money_binders b
                  ON b.user_id=v.user_id
                 AND b.id=v.money_binder_id
                WHERE b.user_id=$1
                  AND b.account_id=$2
            ),0) >= $3::numeric AS allowed
         FROM v_account_balances a
         WHERE a.user_id=$1 AND a.account_id=$2`,
        [userId, accountId, value]
    );

    if (!result.allowed) {
        fail('Insufficient unreserved balance', 409);
    }
}

// Record one actual account movement
export async function movement(client, userId, data) {

    const acc = await account(client, userId, data.account_id);

    if (acc.currency !== data.currency) {
        fail('Currency mismatch');
    }

    const value = amount(data.amount);

    if (data.debit) {
        await available(client, userId, acc.id, value);
    }

    const tx = await one(client,
        `WITH settings AS (
            SELECT COALESCE(
                (SELECT timezone FROM user_settings WHERE user_id=$1),
                'Africa/Dar_es_Salaam'
            ) AS zone
         )
         INSERT INTO transactions (
            user_id, transaction_type, amount,
            currency, description, transaction_date,
            transaction_time, transaction_timezone,
            occurred_at, idempotency_key
         )
         SELECT
            $1,$2,$3::numeric,$4,$5,
            (NOW() AT TIME ZONE zone)::date,
            (NOW() AT TIME ZONE zone)::time,
            zone,NOW(),$6
         FROM settings
         RETURNING id, amount, currency, transaction_type,
             TO_CHAR(transaction_date,'YYYY-MM-DD') AS transaction_date`,
        [
            userId,
            data.type,
            value,
            data.currency,
            data.description,
            uuid(data.key)
        ]
    );

    await client.query(
        `INSERT INTO transaction_entries (
            user_id, transaction_id, account_id,
            signed_amount, currency
         )
         VALUES (
            $1,$2,$3,
            CASE WHEN $4::boolean
                THEN -$5::numeric
                ELSE $5::numeric
            END,$6
         )`,
        [userId,tx.id,acc.id,data.debit,value,data.currency]
    );

    return tx;
}
