import { test } from 'node:test';

const BASE_URL = 'http://localhost:3000/api/v1/auth';


//test user payload
const testUser = {
    first_name: 'Jafari',
    last_name: 'Dadi',
    email: 'jafaridadi@gmail.com',
    password: '1234567890'
};


//Registration Test
test('User Registration', async () => {

    const response = await fetch(`${BASE_URL}/register`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(testUser)
    });

    const result = await response.json();

    if (response.status !== 201) {
        throw new Error(`Expected HTTP 201, received ${response.status}`);
    }

    if (result.status !== 'success') {
        throw new Error('Registration was unsuccessful');
    }

    if (!result.data?.id) {
        throw new Error('User ID was not returned');
    }

    if (result.data.email !== testUser.email) {
        throw new Error('Returned email does not match');
    }

    if ('password_hash' in result.data || 'password' in result.data) {
        throw new Error('Sensitive password information exposed');
    }
});