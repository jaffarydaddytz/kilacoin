import { test } from 'node:test';

const BASE_URL = 'http://localhost:3000/api/v1/auth';

// Existing registered test user
const credentials = {
    email: 'jafaridadi@gmail.com',
    password: '1234567890'
};

// Reject unauthenticated requests
test('Authentication without token', async () => {

    const response = await fetch(`${BASE_URL}/me`);

    if (response.status !== 401) {
        throw new Error(`Expected HTTP 401, received ${response.status}`);
    }
});

// Reject invalid authentication tokens
test('Authentication with invalid token', async () => {

    const response = await fetch(`${BASE_URL}/me`, {
        headers: {
            Authorization: 'Bearer invalid-token'
        }
    });

    if (response.status !== 401) {
        throw new Error(`Expected HTTP 401, received ${response.status}`);
    }
});

// Allow requests with valid authentication tokens
test('Authentication with valid token', async () => {

    // Login to obtain a valid JWT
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

    // Access the protected endpoint
    const response = await fetch(`${BASE_URL}/me`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });

    const result = await response.json();

    // Verify successful authentication
    if (response.status !== 200) {
        throw new Error(`Expected HTTP 200, received ${response.status}`);
    }

    // Verify authenticated user identity
    if (result.data?.id !== loginResult.data.user.id) {
        throw new Error('Authenticated user ID does not match');
    }
});