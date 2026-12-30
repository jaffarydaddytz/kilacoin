import { test } from 'node:test';

const BASE_URL = 'http://localhost:3000/api/v1/auth';

// Existing registered test user
const credentials = {
    email: 'jafaridadi@gmail.com',
    password: '1234567890'
};

// Test user logout and session revocation
test('User Logout', async () => {

    // Login to obtain an authentication token
    const loginResponse = await fetch(`${BASE_URL}/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(credentials)
    });

    const loginResult = await loginResponse.json();

    if (loginResponse.status !== 200 || !loginResult.data?.token) {
        throw new Error('Unable to obtain authentication token');
    }

    const token = loginResult.data.token;

    // Verify that the token works before logout
    const authResponse = await fetch(`${BASE_URL}/me`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    if (authResponse.status !== 200) {
        throw new Error('Authentication failed before logout');
    }

    // Logout using the authentication token
    const logoutResponse = await fetch(`${BASE_URL}/logout`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const logoutResult = await logoutResponse.json();

    // Verify successful logout
    if (logoutResponse.status !== 200) {
        throw new Error(`Expected HTTP 200, received ${logoutResponse.status}`);
    }

    if (logoutResult.status !== 'success') {
        throw new Error('Logout was unsuccessful');
    }

    // Attempt to reuse the revoked token
    const revokedResponse = await fetch(`${BASE_URL}/me`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    // Verify that the revoked token is rejected
    if (revokedResponse.status !== 401) {
        throw new Error('Revoked token is still accepted');
    }
});