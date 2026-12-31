import 'dotenv/config';
import { test } from 'node:test';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import bcrypt from 'bcrypt';
import express from 'express';
import { once } from 'node:events';

import { pool } from '../../../src/config/database.js';
import router from '../../../src/modules/auth/auth.routes.js';
import { createSession } from '../../../src/modules/auth/auth.repository.js';

function check(condition, message) {
    if (!condition) throw new Error(message);
}

test('KilaCoin account security', async t => {

    const client = await pool.connect();

    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    const originalFetch = globalThis.fetch;

    const inbox = [];
    const pending = [];

    const email = `security-${randomUUID()}@example.invalid`;

    const password = randomBytes(18).toString('hex');
    const changedPassword = randomBytes(18).toString('hex');
    const resetPassword = randomBytes(18).toString('hex');

    const initialHash = await bcrypt.hash(password, 10);

    let server;
    let userId;
    let token;
    let secondToken;
    let resetCode;
    let verificationCode;

    try {

        await client.query('BEGIN');

        const db = await client.query(
            'SELECT current_database() AS name'
        );

        check(db.rows[0].name === 'kilacoin', 'Unexpected database');

        for (const table of [
            'users',
            'user_sessions',
            'password_reset_tokens',
            'email_verification_tokens'
        ]) {
            await client.query(
                `CREATE TEMP TABLE ${table}
                 (LIKE public.${table} INCLUDING ALL)
                 ON COMMIT DROP`
            );
        }

        await client.query(
            'SET LOCAL search_path TO pg_temp, pg_catalog'
        );

        const fixture = await client.query(
            `INSERT INTO users (
                first_name, last_name, email, password_hash
             )
             VALUES ('Security', 'Test', $1, $2)
             RETURNING id`,
            [email, initialHash]
        );

        userId = fixture.rows[0].id;

        // Restrict the application to this test connection.
        pool.query = client.query.bind(client);

        pool.connect = async () => ({
            query: async (sql, params) => {

                if (sql === 'BEGIN') {
                    return client.query('SAVEPOINT security_test');
                }

                if (sql === 'COMMIT') {
                    return client.query('RELEASE SAVEPOINT security_test');
                }

                if (sql === 'ROLLBACK') {
                    await client.query(
                        'ROLLBACK TO SAVEPOINT security_test'
                    );

                    return client.query(
                        'RELEASE SAVEPOINT security_test'
                    );
                }

                return client.query(sql, params);
            },
            release() {}
        });

        // Fake provider credentials exist only in this test process.
        process.env.RESEND_API_KEY = 'integration-test-only';
        process.env.EMAIL_FROM = 'test@example.invalid';

        globalThis.fetch = async (url, options) => {

            if (String(url) === 'https://api.resend.com/emails') {

                const message = JSON.parse(options.body);

                check(message.to[0] === email, 'Unexpected recipient');

                const code = message.text.match(
                    /\b[a-f0-9]{64}\b/
                )?.[0];

                check(code, 'Missing email token');

                inbox.push({
                    subject: message.subject,
                    code
                });

                return new Response('{}', { status: 200 });
            }

            throw new Error('External request blocked in test');
        };

        const app = express();

        app.locals.waitUntil = promise => pending.push(promise);

        app.use(express.json());
        app.use('/api/v1/auth', router);

        server = app.listen(0, '127.0.0.1');

        await once(server, 'listening');

        const base =
            `http://127.0.0.1:${server.address().port}/api/v1/auth`;

        async function request(
            path,
            body = {},
            bearer = null,
            method = 'POST'
        ) {

            const headers = {
                'Content-Type': 'application/json'
            };

            if (bearer) {
                headers.Authorization = `Bearer ${bearer}`;
            }

            const response = await originalFetch(base + path, {
                method,
                headers,
                body: method === 'GET'
                    ? undefined
                    : JSON.stringify(body)
            });

            const result = await response.json();

            await Promise.all(pending.splice(0));

            return {
                status: response.status,
                result
            };
        }

        async function login(pass) {

            const response = await request('/login', {
                email,
                password: pass
            });

            check(response.status === 200, 'Login failed');
            check(response.result.data?.token, 'Missing JWT');

            return response.result.data.token;
        }

        await t.test('Login from two devices', async () => {

            token = await login(password);
            secondToken = await login(password);

            check(token !== secondToken, 'Expected distinct sessions');
        });

        await t.test('Reject anonymous password change', async () => {

            const r = await request(
                '/change-password', {}, null, 'PATCH'
            );

            check(r.status === 401, 'Expected 401');
        });

        await t.test('Reject anonymous logout-all', async () => {

            const r = await request('/logout-all');

            check(r.status === 401, 'Expected 401');
        });

        await t.test('Reject anonymous verification request', async () => {

            const r = await request('/request-verification');

            check(r.status === 401, 'Expected 401');
        });

        await t.test('Request email verification', async () => {

            const r = await request(
                '/request-verification', {}, token
            );

            check(r.status === 202, 'Verification request failed');

            verificationCode = inbox.at(-1)?.code;

            check(verificationCode, 'Verification email missing');

            check(
                !JSON.stringify(r.result).includes(verificationCode),
                'Verification token exposed'
            );
        });

        await t.test('Reject invalid verification token', async () => {

            const r = await request('/verify-email', {
                token: randomBytes(32).toString('hex')
            });

            check(r.status === 400, 'Expected 400');
        });

        await t.test('Verify email successfully', async () => {

            const r = await request('/verify-email', {
                token: verificationCode
            });

            check(r.status === 200, 'Verification failed');

            const user = await client.query(
                'SELECT email_verified_at FROM users WHERE id=$1',
                [userId]
            );

            check(user.rows[0].email_verified_at, 'Email unverified');
        });

        await t.test('Reject reused verification token', async () => {

            const r = await request('/verify-email', {
                token: verificationCode
            });

            check(r.status === 400, 'Token reuse accepted');
        });

        await t.test('Reject incorrect current password', async () => {

            const r = await request('/change-password', {
                current_password: 'IncorrectPassword',
                new_password: changedPassword
            }, token, 'PATCH');

            check(r.status === 401, 'Expected 401');
        });

        await t.test('Reject short password', async () => {

            const r = await request('/change-password', {
                current_password: password,
                new_password: 'abc'
            }, token, 'PATCH');

            check(r.status === 400, 'Expected 400');
        });

        await t.test('Change password', async () => {

            const r = await request('/change-password', {
                current_password: password,
                new_password: changedPassword
            }, token, 'PATCH');

            check(r.status === 200, 'Password change failed');
        });

        await t.test('Revoke both sessions after password change', async () => {

            for (const jwt of [token, secondToken]) {

                const r = await request('/me', {}, jwt, 'GET');

                check(r.status === 401, 'Old session remains active');
            }
        });

        await t.test('Prevent stale login session creation', async () => {

            let rejected = false;

            try {

                await createSession({
                    user_id: userId,
                    token_id: randomUUID(),
                    expires_at: new Date(Date.now() + 3600000),
                    password_hash: initialHash
                });

            } catch (error) {
                rejected = error.statusCode === 401;
            }

            check(rejected, 'Stale password created a session');
        });

        await t.test('Reject previous password', async () => {

            const r = await request('/login', { email, password });

            check(r.status === 401, 'Old password accepted');
        });

        await t.test('Login with changed password', async () => {

            token = await login(changedPassword);
        });

        await t.test('Protect unknown email privacy', async () => {

            const count = inbox.length;

            const r = await request('/forgot-password', {
                email: `missing-${randomUUID()}@example.invalid`
            });

            check(r.status === 202, 'Expected generic response');
            check(inbox.length === count, 'Unexpected email');
        });

        await t.test('Request password reset', async () => {

            const r = await request('/forgot-password', { email });

            check(r.status === 202, 'Reset request failed');

            resetCode = inbox.at(-1)?.code;

            check(resetCode, 'Reset code missing');
            check(resetCode !== verificationCode, 'Incorrect token');

            check(
                !JSON.stringify(r.result).includes(resetCode),
                'Reset code exposed'
            );
        });

        await t.test('Store only hashed reset tokens', async () => {

            const result = await client.query(
                `SELECT token_hash
                 FROM password_reset_tokens
                 WHERE user_id=$1 AND used_at IS NULL`,
                [userId]
            );

            const expected = createHash('sha256')
                .update(resetCode)
                .digest('hex');

            check(
                result.rows[0]?.token_hash === expected,
                'Incorrect token storage'
            );
        });

        await t.test('Prevent repeated reset emails during cooldown', async () => {

            const count = inbox.length;

            const r = await request('/forgot-password', { email });

            check(r.status === 202, 'Expected 202');
            check(inbox.length === count, 'Cooldown failed');
        });

        await t.test('Reject invalid password reset token', async () => {

            const r = await request('/reset-password', {
                token: randomBytes(32).toString('hex'),
                new_password: resetPassword
            });

            check(r.status === 400, 'Expected 400');
        });

        await t.test('Reject expired reset token', async () => {

            const expired = randomBytes(32).toString('hex');

            const hash = createHash('sha256')
                .update(expired)
                .digest('hex');

            await client.query(
                `INSERT INTO password_reset_tokens (
                    user_id, token_hash, created_at, expires_at
                 )
                 VALUES (
                    $1, $2,
                    clock_timestamp() - INTERVAL '2 hours',
                    clock_timestamp() - INTERVAL '1 hour'
                 )`,
                [userId, hash]
            );

            const r = await request('/reset-password', {
                token: expired,
                new_password: resetPassword
            });

            check(r.status === 400, 'Expired token accepted');
        });

        await t.test('Reset password successfully', async () => {

            const r = await request('/reset-password', {
                token: resetCode,
                new_password: resetPassword
            });

            check(r.status === 200, 'Password reset failed');
        });

        await t.test('Reject reused reset token', async () => {

            const r = await request('/reset-password', {
                token: resetCode,
                new_password: changedPassword
            });

            check(r.status === 400, 'Reset token reused');
        });

        await t.test('Revoke sessions after reset', async () => {

            const r = await request('/me', {}, token, 'GET');

            check(r.status === 401, 'Session still active');
        });

        await t.test('Login with recovered password', async () => {

            token = await login(resetPassword);
            secondToken = await login(resetPassword);
        });

        await t.test('Logout all devices', async () => {

            const r = await request('/logout-all', {}, token);

            check(r.status === 200, 'Logout-all failed');

            check(
                r.result.data.revoked_sessions === 2,
                'Incorrect revoked session count'
            );
        });

        await t.test('Confirm all devices logged out', async () => {

            for (const jwt of [token, secondToken]) {

                const r = await request('/me', {}, jwt, 'GET');

                check(r.status === 401, 'Session remains active');
            }
        });

        await t.test('Enforce password recovery rate limit', async () => {

            let limited = false;

            for (let i = 0; i < 6; i++) {

                const r = await request('/forgot-password', {
                    email: `missing-${randomUUID()}@example.invalid`
                });

                if (r.status === 429) {
                    limited = true;
                    break;
                }
            }

            check(limited, 'Rate limit missing');
        });

    } finally {

        await Promise.allSettled(pending);

        globalThis.fetch = originalFetch;

        pool.query = originalQuery;
        pool.connect = originalConnect;

        if (server) {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }

        try {
            await client.query('ROLLBACK');
            console.log('Temporary security test data rolled back.');
        } finally {
            client.release();
            await pool.end();
        }
    }
});
