import { test } from 'node:test';

const BASE_URL = 'http://localhost:3000/api/v1/auth';

// Existing registered test user
const credentials = {
    email: 'jafaridadi@gmail.com',
    password: '1234567890'
};

// Test successful user login
test('User Login', async () => {

    // Send login request
    const response = await fetch(`${BASE_URL}/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(credentials)
    });

    // Parse response
    const result = await response.json();

    // Verify HTTP status
    if (response.status !== 200) {
        throw new Error(`Expected HTTP 200, received ${response.status}`);
    }

    // Verify response status
    if (result.status !== 'success') {
        throw new Error('Login was unsuccessful');
    }

    // Verify authentication token
    if (!result.data?.token) {
        throw new Error('Authentication token was not returned');
    }

    // Verify user information
    if (!result.data?.user?.id) {
        throw new Error('User information was not returned');
    }

    // Verify sensitive information is not exposed
    if (
        'password_hash' in result.data.user ||
        'password' in result.data.user
    ) {
        throw new Error('Sensitive password information exposed');
    }
});