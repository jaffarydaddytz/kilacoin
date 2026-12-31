import bcrypt from 'bcrypt';
import { randomBytes, createHash } from 'node:crypto';

import {
    transaction,
    issueToken,
    invalidateToken,
    consumeToken,
    savePassword,
    revokeAll,
    lockUser,
    securityError
} from './security.repository.js';

import {
    emailConfigured,
    sendSecurityEmail
} from './security.email.js';

const rounds = Number(process.env.BCRYPT_ROUNDS || 12);

if (!Number.isInteger(rounds) || rounds < 10 || rounds > 16) {
    throw new Error('BCRYPT_ROUNDS must be between 10 and 16');
}

function hashToken(token) {
    return createHash('sha256').update(token).digest('hex');
}

function validateToken(token) {
    if (
        typeof token !== 'string' ||
        !/^[a-f0-9]{64}$/.test(token)
    ) {
        throw securityError('Invalid or expired token');
    }

    return hashToken(token);
}

function validatePassword(password) {
    if (
        typeof password !== 'string' ||
        !password.trim() ||
        password.length < 8 ||
        Buffer.byteLength(password, 'utf8') > 72
    ) {
        throw securityError(
            'Password must contain at least 8 characters and at most 72 bytes'
        );
    }
}

async function deliver(type, identifier) {

    const token = randomBytes(32).toString('hex');
    const hash = hashToken(token);

    const email = await issueToken(type, identifier, hash);

    if (!email) return;

    try {
        await sendSecurityEmail(email, type, token);
    } catch (error) {
        await invalidateToken(type, hash);
        throw error;
    }
}

export function requestReset(email) {

    if (
        typeof email !== 'string' ||
        email.trim().length > 255 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
        throw securityError('Invalid email address');
    }

    if (!emailConfigured()) {
        throw securityError('Email service is unavailable', 503);
    }

    // Respond uniformly without waiting for account lookup.
    const task = deliver('reset', email.trim().toLowerCase());

    task.catch(() => {
        console.error('Password recovery delivery failed');
    });

    return task;
}

export async function requestVerification(userId) {

    if (!emailConfigured()) {
        throw securityError('Email service is unavailable', 503);
    }

    await deliver('verify', userId);
}

export async function resetPassword(token, newPassword) {

    const hash = validateToken(token);

    validatePassword(newPassword);

    return transaction(async client => {

        const user = await consumeToken(client, 'reset', hash);

        if (await bcrypt.compare(newPassword, user.password_hash)) {
            throw securityError('Choose a different password');
        }

        const passwordHash = await bcrypt.hash(newPassword, rounds);

        await savePassword(client, user.id, passwordHash);
    });
}

export async function verifyEmail(token) {

    const hash = validateToken(token);

    return transaction(async client => {

        const user = await consumeToken(client, 'verify', hash);

        await client.query(
            `UPDATE users
             SET email_verified_at = COALESCE(
                    email_verified_at, clock_timestamp()
                 ),
                 updated_at = clock_timestamp()
             WHERE id = $1`,
            [user.id]
        );
    });
}

export async function changePassword(
    userId,
    sessionId,
    currentPassword,
    newPassword
) {

    validatePassword(newPassword);

    if (
        typeof currentPassword !== 'string' ||
        !currentPassword ||
        Buffer.byteLength(currentPassword, 'utf8') > 72
    ) {
        throw securityError('Current password is required');
    }

    return transaction(async client => {

        const user = await lockUser(client, userId, sessionId);

        const matches = await bcrypt.compare(
            currentPassword,
            user.password_hash
        );

        if (!matches) {
            throw securityError('Incorrect current password', 401);
        }

        if (currentPassword === newPassword) {
            throw securityError('Choose a different password');
        }

        const passwordHash = await bcrypt.hash(newPassword, rounds);

        await savePassword(client, userId, passwordHash);
    });
}

export async function logoutAll(userId, sessionId) {

    return transaction(async client => {

        await lockUser(client, userId, sessionId);

        return revokeAll(client, userId);
    });
}
