import { test, before, after } from 'node:test';
import 'dotenv/config';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;

// Login before running tests
before(async () => {

    const response = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: process.env.TEST_USER_EMAIL,
            password: process.env.TEST_USER_PASSWORD
        })
    });

    const result = await response.json();

    if (response.status !== 200 || !result.data?.token) {
        throw new Error(`Login failed: ${result.message}`);
    }

    token = result.data.token;
});

// Retrieve money types
test('Retrieve money types', async () => {

    const response = await fetch(`${BASE_URL}/accounts/money-types`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const result = await response.json();

    if (response.status !== 200) {
        throw new Error(`Expected HTTP 200, received ${response.status}`);
    }

    if (!Array.isArray(result.data)) {
        throw new Error('Expected money types array');
    }

    const expectedTypes = ['CASH', 'BANK', 'MOBILE_MONEY'];

    for (const code of expectedTypes) {
        if (!result.data.some(type => type.code === code)) {
            throw new Error(`Missing money type: ${code}`);
        }
    }

    console.table(result.data);
});

// Retrieve account purposes
test('Retrieve account purposes', async () => {

    const response = await fetch(`${BASE_URL}/accounts/purposes`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const result = await response.json();

    if (response.status !== 200) {
        throw new Error(`Expected HTTP 200, received ${response.status}`);
    }

    if (!Array.isArray(result.data)) {
        throw new Error('Expected account purposes array');
    }

    const expectedPurposes = [
        'EVERYDAY',
        'SAVINGS',
        'INCOME',
        'BILLS',
        'BUSINESS'
    ];

    for (const code of expectedPurposes) {
        if (!result.data.some(p => p.code === code && p.is_default)) {
            throw new Error(`Missing default purpose: ${code}`);
        }
    }

    console.table(result.data);
});

// Logout after testing
after(async () => {

    if (!token) return;

    const response = await fetch(`${BASE_URL}/auth/logout`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    if (!response.ok) {
        throw new Error('Logout failed');
    }
});
