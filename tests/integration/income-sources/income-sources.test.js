import 'dotenv/config';
import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000/api/v1';
const run = randomUUID();

let token;
let userId;
let sourceId;
let secondId;
let expectedId;
let otherUserId;
let otherSourceId;

const sourceIds = [];

async function api(
    method, path, body, expected, authenticated = true
) {

    const headers = {
        'Content-Type': 'application/json'
    };

    if (authenticated) {
        headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(base + path, {
        method,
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

    const result = JSON.parse(text);

    if (
        method === 'POST' &&
        path === '/income-sources' &&
        result.data?.id
    ) {
        sourceIds.push(result.data.id);
    }

    return result.data;
}

before(async () => {

    const login = await api('POST', '/auth/login', {
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD
    }, 200, false);

    token = login.token;

    const user = await pool.query(
        `SELECT id FROM users
         WHERE LOWER(email)=LOWER($1)`,
        [process.env.TEST_USER_EMAIL]
    );

    userId = user.rows[0]?.id;

    if (!token || !userId) {
        throw new Error('Test authentication failed');
    }

    // Isolated inactive user for ownership tests
    const other = await pool.query(
        `INSERT INTO users (
            first_name, last_name, email,
            password_hash, status
         )
         VALUES ('Test','Owner',$1,$2,'INACTIVE')
         RETURNING id`,
        [`${run}@example.invalid`, randomUUID()]
    );

    otherUserId = other.rows[0].id;

    const source = await pool.query(
        `INSERT INTO income_sources (user_id,name)
         VALUES ($1,$2)
         RETURNING id`,
        [otherUserId, `Private ${run}`]
    );

    otherSourceId = source.rows[0].id;
});

test('Create salary income source', async () => {

    const data = await api('POST', '/income-sources', {
        name: `Salary ${run}`,
        description: 'Monthly employment salary'
    }, 201);

    sourceId = data.id;

    if (!sourceId || data.status !== 'ACTIVE') {
        throw new Error('Income source creation failed');
    }
});

test('Create business income source', async () => {

    const data = await api('POST', '/income-sources', {
        name: `Business ${run}`
    }, 201);

    secondId = data.id;
});

test('Reject duplicate name ignoring case and spaces', async () => {

    await api('POST', '/income-sources', {
        name: `  SALARY ${run.toUpperCase()}  `
    }, 409);
});

test('Reject missing name', async () => {
    await api('POST', '/income-sources', {
        description: 'Missing name'
    }, 400);
});

test('Reject blank name', async () => {
    await api('POST', '/income-sources', {
        name: '   '
    }, 400);
});

test('Reject excessively long name', async () => {
    await api('POST', '/income-sources', {
        name: 'A'.repeat(151)
    }, 400);
});

test('Reject invalid description', async () => {
    await api('POST', '/income-sources', {
        name: `Invalid ${run}`,
        description: 50000
    }, 400);
});

test('Reject ownership manipulation', async () => {
    await api('POST', '/income-sources', {
        name: `Invalid ${run}`,
        user_id: otherUserId
    }, 400);
});

test('Retrieve active income sources', async () => {

    const rows = await api(
        'GET', '/income-sources', undefined, 200
    );

    if (!rows.some(row => row.id === sourceId)) {
        throw new Error('Income source missing');
    }

    if (rows.some(row => row.id === otherSourceId)) {
        throw new Error('Cross-user information exposed');
    }
});

test('Retrieve individual income source', async () => {

    const data = await api(
        'GET', `/income-sources/${sourceId}`, undefined, 200
    );

    if (data.id !== sourceId) {
        throw new Error('Incorrect income source');
    }
});

test('Update income source', async () => {

    const data = await api(
        'PATCH',
        `/income-sources/${sourceId}`,
        {
            name: `Employment ${run}`,
            description: 'Updated salary source'
        },
        200
    );

    if (data.name !== `Employment ${run}`) {
        throw new Error('Source update failed');
    }
});

test('Allow clearing optional description', async () => {

    const data = await api(
        'PATCH',
        `/income-sources/${sourceId}`,
        { description: null },
        200
    );

    if (data.description !== null) {
        throw new Error('Description was not cleared');
    }
});

test('Reject duplicate name during update', async () => {
    await api(
        'PATCH',
        `/income-sources/${sourceId}`,
        { name: `Business ${run}` },
        409
    );
});

test('Reject empty update', async () => {
    await api('PATCH', `/income-sources/${sourceId}`, {}, 400);
});

test('Reject invalid UUID', async () => {
    await api('GET', '/income-sources/invalid', undefined, 400);
});

test('Reject nonexistent income source', async () => {
    await api(
        'GET', `/income-sources/${randomUUID()}`, undefined, 404
    );
});

test('Prevent cross-user source retrieval', async () => {
    await api(
        'GET', `/income-sources/${otherSourceId}`, undefined, 404
    );
});

test('Prevent cross-user modifications', async () => {
    await api(
        'PATCH',
        `/income-sources/${otherSourceId}`,
        { name: 'Unauthorized change' },
        404
    );
});

test('Prevent cross-user archiving', async () => {
    await api(
        'PATCH',
        `/income-sources/${otherSourceId}/archive`,
        {},
        404
    );
});

test('Archive income source', async () => {

    const data = await api(
        'PATCH',
        `/income-sources/${sourceId}/archive`,
        {},
        200
    );

    if (data.status !== 'ARCHIVED') {
        throw new Error('Archive failed');
    }
});

test('Exclude archived sources from active list', async () => {

    const rows = await api(
        'GET','/income-sources',undefined,200
    );

    if (rows.some(row => row.id === sourceId)) {
        throw new Error('Archived source still active');
    }
});

test('Retrieve archived income sources', async () => {

    const rows = await api(
        'GET','/income-sources?status=ARCHIVED',undefined,200
    );

    if (!rows.some(row => row.id === sourceId)) {
        throw new Error('Archived source missing');
    }
});

test('Reject editing archived income source', async () => {
    await api(
        'PATCH',
        `/income-sources/${sourceId}`,
        { name: 'Invalid update' },
        409
    );
});

test('Reject duplicate archive', async () => {
    await api(
        'PATCH',
        `/income-sources/${sourceId}/archive`,
        {},
        409
    );
});

test('Restore archived income source', async () => {

    const data = await api(
        'PATCH',
        `/income-sources/${sourceId}/restore`,
        {},
        200
    );

    if (data.status !== 'ACTIVE') {
        throw new Error('Restore failed');
    }
});

test('Reject duplicate restore', async () => {
    await api(
        'PATCH',
        `/income-sources/${sourceId}/restore`,
        {},
        409
    );
});

test('Protect source with pending expected income', async () => {

    const result = await pool.query(
        `INSERT INTO expected_incomes (
            user_id, income_source_id,
            expected_amount, currency, expected_date
         )
         VALUES ($1,$2,1500000,'TZS',CURRENT_DATE + 30)
         RETURNING id`,
        [userId, secondId]
    );

    expectedId = result.rows[0].id;

    await api(
        'PATCH',
        `/income-sources/${secondId}/archive`,
        {},
        409
    );
});

test('Verify income source audit history', async () => {

    const result = await pool.query(
        `SELECT action
         FROM audit_logs
         WHERE user_id=$1
           AND entity_type='INCOME_SOURCE'
           AND entity_id=$2`,
        [userId, sourceId]
    );

    const actions = result.rows.map(row => row.action);

    for (const action of ['CREATE','UPDATE','ARCHIVE','RESTORE']) {
        if (!actions.includes(action)) {
            throw new Error(`Missing audit action: ${action}`);
        }
    }

    console.table(result.rows);
});

test('Reject unauthenticated access', async () => {
    await api('GET', '/income-sources', undefined, 401, false);
});

test('Reject invalid status filter', async () => {
    await api(
        'GET', '/income-sources?status=INVALID', undefined, 400
    );
});

after(async () => {

    try {
        const client = await pool.connect();

        try {
            await client.query('BEGIN');

            await client.query(
                `DELETE FROM expected_incomes
                 WHERE user_id=$1 AND id=$2`,
                [userId, expectedId]
            );

            await client.query(
                `DELETE FROM audit_logs
                 WHERE user_id=$1
                   AND entity_type='INCOME_SOURCE'
                   AND entity_id=ANY($2::uuid[])`,
                [userId, sourceIds]
            );

            await client.query(
                `DELETE FROM income_sources
                 WHERE user_id=$1 AND id=ANY($2::uuid[])`,
                [userId, sourceIds]
            );

            await client.query(
                `DELETE FROM income_sources
                 WHERE user_id=$1 AND id=$2`,
                [otherUserId, otherSourceId]
            );

            await client.query(
                `DELETE FROM users
                 WHERE id=$1 AND email=$2`,
                [otherUserId, `${run}@example.invalid`]
            );

            await client.query('COMMIT');

            console.log('Temporary income source records removed.');

        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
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
