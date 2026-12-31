import 'dotenv/config';

import { test, after } from 'node:test';
import { randomUUID } from 'node:crypto';

import finance from '../../../src/modules/finance/finance.routes.js';
import accounts from '../../../src/modules/accounts/accounts.routes.js';
import expenses from '../../../src/modules/expenses/expenses.routes.js';
import transfers from '../../../src/modules/transfers/transfers.routes.js';
import binders from '../../../src/modules/binders/binders.routes.js';
import paydays from '../../../src/modules/paydays/paydays.routes.js';
import allocations from '../../../src/modules/paydays/allocations.routes.js';
import sources from '../../../src/modules/income-sources/income-sources.routes.js';
import expected from '../../../src/modules/expected-incomes/expected-incomes.routes.js';

import { pool } from '../../../src/config/database.js';

const base = 'http://localhost:3000';

let token;

// Reusable HTTP request
async function request(
    method,
    path,
    {
        body,
        raw,
        bearer,
        headers = {}
    } = {}
) {

    const requestHeaders = {
        ...headers
    };

    if (body !== undefined || raw !== undefined) {
        requestHeaders['Content-Type'] = 'application/json';
    }

    if (bearer) {
        requestHeaders.Authorization = `Bearer ${bearer}`;
    }

    const response = await fetch(base + path, {
        method,
        headers: requestHeaders,
        body: raw !== undefined
            ? raw
            : body !== undefined
                ? JSON.stringify(body)
                : undefined,
        signal: AbortSignal.timeout(30000)
    });

    const contentType =
        response.headers.get('content-type') ?? '';

    const responseText = await response.text();

    if (!contentType.includes('application/json')) {
        throw new Error(
            `${method} ${path}: expected JSON, received ${contentType}`
        );
    }

    let result;

    try {
        result = JSON.parse(responseText);
    } catch {
        throw new Error(`${method} ${path}: invalid JSON response`);
    }

    return {
        status: response.status,
        headers: response.headers,
        result
    };
}

function verify(response, expected, label) {

    if (response.status !== expected) {
        throw new Error(
            `${label}: expected ${expected}, received ${response.status}: ${response.result.message}`
        );
    }

    if (!response.headers.get('x-request-id')) {
        throw new Error(`${label}: missing request ID`);
    }

    if (expected >= 400 && response.result.status !== 'error') {
        throw new Error(`${label}: invalid error response`);
    }

    if (expected < 400 && response.result.status !== 'success') {
        throw new Error(`${label}: invalid success response`);
    }
}

// Infrastructure tests
test('API health endpoint', async () => {
    const response = await request('GET','/health');
    verify(response,200,'Health');
});

test('Database readiness endpoint', async () => {
    const response = await request('GET','/ready');
    verify(response,200,'Readiness');
});

test('Unique request identifiers', async () => {

    const first = await request('GET','/health');
    const second = await request('GET','/health');

    const a = first.headers.get('x-request-id');
    const b = second.headers.get('x-request-id');

    if (!a || !b || a === b) {
        throw new Error('Request IDs are missing or duplicated');
    }
});

test('Hide Express server identity', async () => {
    const response = await request('GET','/health');

    if (response.headers.has('x-powered-by')) {
        throw new Error('Express identity exposed');
    }
});

test('Verify content type protection', async () => {
    const response = await request('GET','/health');

    if (response.headers.get('x-content-type-options') !== 'nosniff') {
        throw new Error('Content type protection missing');
    }
});

test('Unknown endpoint returns JSON 404', async () => {
    const response = await request(
        'GET','/api/v1/nonexistent-endpoint'
    );

    verify(response,404,'Unknown endpoint');
});

test('Malformed JSON returns HTTP 400', async () => {
    const response = await request(
        'POST','/api/v1/auth/login',
        { raw: '{"email":' }
    );

    verify(response,400,'Malformed JSON');
});

test('Oversized JSON returns HTTP 413', async () => {
    const response = await request(
        'POST','/api/v1/auth/login',
        { body: { value: 'X'.repeat(120000) } }
    );

    verify(response,413,'Oversized request');
});

test('Reject invalid authentication token', async () => {
    const response = await request(
        'GET','/api/v1/auth/me',
        { bearer: 'invalid-test-token' }
    );

    verify(response,401,'Invalid token');
});

// Discover registered financial endpoints
const modules = [
    ['/api/v1',finance],
    ['/api/v1/accounts',accounts],
    ['/api/v1/expenses',expenses],
    ['/api/v1/transfers',transfers],
    ['/api/v1',binders],
    ['/api/v1/paydays',paydays],
    ['/api/v1/paydays',allocations],
    ['/api/v1/income-sources',sources],
    ['/api/v1/expected-incomes',expected]
];

const endpoints = new Map();

for (const [prefix,router] of modules) {

    for (const layer of router.stack) {

        if (!layer.route) continue;

        const route = layer.route;

        if (typeof route.path !== 'string') continue;

        for (const method of Object.keys(route.methods)) {

            const fullPath = (
                prefix + route.path
            ).replace(/\/$/, '');

            endpoints.set(
                `${method}:${fullPath}`,
                {
                    method: method.toUpperCase(),
                    path: fullPath
                }
            );
        }
    }
}

console.log('Financial endpoints discovered:',endpoints.size);

// Verify authentication protection
for (const {method,path} of endpoints.values()) {

    test(`Protected ${method} ${path}`, async () => {

        const url = path.replace(
            /:[A-Za-z0-9_]+/g,
            () => randomUUID()
        );

        const response = await request(
            method,
            url,
            {
                body: ['POST','PATCH','PUT'].includes(method)
                    ? {}
                    : undefined
            }
        );

        verify(response,401,`${method} ${path}`);
    });
}

// Authenticate test user
test('Authenticate integration test user', async () => {

    if (
        !process.env.TEST_USER_EMAIL ||
        !process.env.TEST_USER_PASSWORD
    ) {
        throw new Error('Test credentials missing');
    }

    const response = await request(
        'POST',
        '/api/v1/auth/login',
        {
            body: {
                email: process.env.TEST_USER_EMAIL,
                password: process.env.TEST_USER_PASSWORD
            }
        }
    );

    verify(response,200,'Login');

    token = response.result.data?.token;

    if (!token) {
        throw new Error('Authentication token missing');
    }

    if (!response.headers.get('ratelimit')) {
        throw new Error('Login rate limit header missing');
    }
});

// Authenticated GET endpoint verification
for (const {method,path} of endpoints.values()) {

    if (method !== 'GET' || path.includes(':')) continue;

    test(`Authenticated GET ${path}`, async () => {

        if (!token) {
            throw new Error('Authentication setup failed');
        }

        const response = await request(
            'GET',
            path,
            { bearer:token }
        );

        verify(response,200,path);

        if (!Object.hasOwn(response.result,'data')) {
            throw new Error(`${path}: missing response data`);
        }
    });
}

// Financial dashboard response
test('Verify financial dashboard structure', async () => {

    const response = await request(
        'GET','/api/v1/dashboard',
        { bearer:token }
    );

    verify(response,200,'Dashboard');

    const data = response.result.data;

    const sections = [
        'balances',
        'reservations',
        'goals',
        'debts',
        'projected',
        'cash_flow',
        'spending'
    ];

    for (const section of sections) {
        if (!Array.isArray(data?.[section])) {
            throw new Error(`Invalid dashboard section: ${section}`);
        }
    }

    console.log('Dashboard sections verified:',sections.length);
});

// Validate invalid report dates
test('Reject incorrect reporting date range', async () => {

    const response = await request(
        'GET',
        '/api/v1/reports/cash-flow?from=2027-02-01&to=2027-01-01',
        { bearer:token }
    );

    verify(response,400,'Report date range');
});

// Validate invalid financial identifiers
test('Reject malformed financial account ID', async () => {

    const response = await request(
        'GET',
        '/api/v1/accounts/invalid-id',
        { bearer:token }
    );

    verify(response,400,'Account ID');
});

test('Reject nonexistent income plan', async () => {

    const response = await request(
        'GET',
        `/api/v1/income-plans/${randomUUID()}`,
        { bearer:token }
    );

    verify(response,404,'Income plan');
});

// Verify authenticated user
test('Retrieve authenticated user', async () => {

    const response = await request(
        'GET',
        '/api/v1/auth/me',
        { bearer:token }
    );

    verify(response,200,'Authenticated user');
});

// Logout
test('Revoke current authentication session', async () => {

    const response = await request(
        'POST',
        '/api/v1/auth/logout',
        { bearer:token }
    );

    verify(response,200,'Logout');
});

// Ensure revoked session cannot access finances
test('Reject revoked token on financial dashboard', async () => {

    const response = await request(
        'GET',
        '/api/v1/dashboard',
        { bearer:token }
    );

    verify(response,401,'Revoked session');

    token = null;
});

after(async () => {

    try {
        if (token) {
            await fetch(`${base}/api/v1/auth/logout`, {
                method:'POST',
                headers:{
                    Authorization:`Bearer ${token}`
                },
                signal:AbortSignal.timeout(15000)
            });
        }
    } finally {
        await pool.end();
    }
});
