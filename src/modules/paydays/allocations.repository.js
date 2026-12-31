import { reserveEnvelope } from '../binders/binders.repository.js';
import { pool } from '../../config/database.js';

function fail(message, statusCode) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

// Execute related operations atomically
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

// Verify linked destination ownership and availability
async function verifyLink(client, userId, type, id) {
    const queries = {
        ACCOUNT: `SELECT id, currency FROM accounts
            WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
            FOR SHARE`,

        ENVELOPE: `SELECT e.id, a.currency
            FROM envelopes e
            JOIN money_binders b
              ON b.user_id=e.user_id AND b.id=e.money_binder_id
            JOIN accounts a
              ON a.user_id=b.user_id AND a.id=b.account_id
            WHERE e.user_id=$1 AND e.id=$2
              AND e.status='ACTIVE'
              AND b.status='ACTIVE'
              AND a.status='ACTIVE'
            FOR UPDATE OF a FOR SHARE OF e,b`,

        DEBT: `SELECT id, currency FROM debts
            WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
            FOR SHARE`,

        PERSON: `SELECT id FROM contacts
            WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
            FOR SHARE`
    };

    if (!queries[type]) return null;

    const result = await client.query(
        queries[type], [userId, id]
    );

    if (!result.rows.length) {
        fail('Invalid or unavailable destination link', 400);
    }

    return result.rows[0];
}

// Create allocation destination
export const createDestination = async (userId, data) => {
    return transaction(async client => {

        await verifyLink(
            client, userId, data.destination_type, data.linked_id
        );

        const type = data.destination_type;

        const result = await client.query(
            `INSERT INTO allocation_destinations (
                user_id, name, destination_type,
                linked_account_id, linked_envelope_id,
                linked_debt_id, linked_contact_id, description
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            RETURNING id, name, destination_type,
                linked_account_id, linked_envelope_id,
                linked_debt_id, linked_contact_id,
                description, status, created_at`,
            [
                userId,
                data.name,
                type,
                type === 'ACCOUNT' ? data.linked_id : null,
                type === 'ENVELOPE' ? data.linked_id : null,
                type === 'DEBT' ? data.linked_id : null,
                type === 'PERSON' ? data.linked_id : null,
                data.description
            ]
        );

        return result.rows[0];
    });
};

// Retrieve active destinations
export const findDestinations = async userId => {
    const result = await pool.query(
        `SELECT id, name, destination_type,
            linked_account_id, linked_envelope_id,
            linked_debt_id, linked_contact_id,
            description, status, created_at
         FROM allocation_destinations
         WHERE user_id=$1 AND status='ACTIVE'
         ORDER BY name ASC, id ASC`,
        [userId]
    );

    return result.rows;
};

// Allocate money from a recorded payday
export const createAllocation = async (userId, receiptId, data) => {
    return transaction(async client => {

        // Serialize allocations against the same payday
        const receipt = await client.query(
            `SELECT ir.id, ir.received_amount, ir.currency, ir.receiving_account_id, ir.transaction_id, ir.created_at
             FROM income_receipts ir
             JOIN transactions t
               ON t.user_id=ir.user_id AND t.id=ir.transaction_id
             WHERE ir.user_id=$1 AND ir.id=$2
               AND t.status='POSTED'
               AND t.transaction_type='INCOME'
             FOR UPDATE OF ir, t`,
            [userId, receiptId]
        );

        if (!receipt.rows.length) {
            fail('Payday not found or unavailable', 404);
        }

        const payday = receipt.rows[0];

        const destination = await client.query(
            `SELECT id, destination_type,
                COALESCE(
                    linked_account_id, linked_envelope_id,
                    linked_debt_id, linked_contact_id
                ) AS linked_id
             FROM allocation_destinations
             WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
             FOR SHARE`,
            [userId, data.destination_id]
        );

        if (!destination.rows.length) {
            fail('Invalid allocation destination', 400);
        }

        const target = destination.rows[0];

        const link = await verifyLink(
            client, userId, target.destination_type, target.linked_id
        );

        if (link?.currency && link.currency !== payday.currency) {
            fail('Destination currency does not match payday', 400);
        }

        // Calculate using PostgreSQL decimal precision
        const check = await client.query(
            `SELECT
                COALESCE(SUM(amount),0) + $3::numeric
                    <= $4::numeric AS allowed,
                COUNT(*) FILTER (
                    WHERE destination_id=$5
                )::int AS duplicate
             FROM payday_allocations
             WHERE user_id=$1 AND income_receipt_id=$2`,
            [
                userId, receiptId, data.amount,
                payday.received_amount, data.destination_id
            ]
        );

        if (check.rows[0].duplicate > 0) {
            fail('Destination already allocated for this payday', 409);
        }

        if (!check.rows[0].allowed) {
            fail('Allocation exceeds remaining payday amount', 409);
        }

        const result = await client.query(
            `INSERT INTO payday_allocations (
                user_id, income_receipt_id, destination_id,
                amount, currency, description
             )
             VALUES ($1,$2,$3,$4,$5,$6)
             RETURNING id, income_receipt_id, destination_id,
                amount, currency, description, created_at`,
            [
                userId, receiptId, data.destination_id,
                data.amount, payday.currency, data.description
            ]
        );

        const allocation = result.rows[0];

        // Automatically reserve the payday allocation
        if (target.destination_type === 'ENVELOPE') {

            await reserveEnvelope(
                client,
                userId,
                target.linked_id,
                data.amount,
                'ALLOCATE',
                data.description,
                {
                    ...payday,
                    allocation_id: allocation.id,
                    transfer_id: data.transfer_id
                }
            );

        } else if (data.transfer_id != null) {
            fail('Transfer ID only applies to envelope destinations', 400);
        }


        await client.query(
            `INSERT INTO audit_logs (
                user_id, action, entity_type, entity_id, new_data
             )
             VALUES ($1,'CREATE','PAYDAY_ALLOCATION',$2,$3::jsonb)`,
            [userId, allocation.id, JSON.stringify(allocation)]
        );

        return allocation;
    });
};

// Retrieve payday allocation breakdown
export const findAllocations = async (userId, receiptId) => {

    const result = await pool.query(
        `SELECT
            ir.id AS payday_id,
            ir.received_amount,
            ir.currency,
            COALESCE(SUM(pa.amount),0)::numeric(19,4)
                AS allocated_amount,
            (ir.received_amount - COALESCE(SUM(pa.amount),0))
                ::numeric(19,4) AS unallocated_amount,
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'id', pa.id,
                        'destination_id', d.id,
                        'destination_name', d.name,
                        'destination_type', d.destination_type,
                        'amount', pa.amount::text,
                        'description', pa.description,
                        'created_at', pa.created_at
                    )
                    ORDER BY pa.created_at, pa.id
                ) FILTER (WHERE pa.id IS NOT NULL),
                '[]'::jsonb
            ) AS allocations
         FROM income_receipts ir
         JOIN transactions t
           ON t.user_id=ir.user_id AND t.id=ir.transaction_id
         LEFT JOIN payday_allocations pa
           ON pa.user_id=ir.user_id AND pa.income_receipt_id=ir.id
         LEFT JOIN allocation_destinations d
           ON d.user_id=pa.user_id AND d.id=pa.destination_id
         WHERE ir.user_id=$1 AND ir.id=$2
           AND t.status='POSTED'
           AND t.transaction_type='INCOME'
         GROUP BY ir.id`,
        [userId, receiptId]
    );

    if (!result.rows.length) {
        fail('Payday not found', 404);
    }

    return result.rows[0];
};
