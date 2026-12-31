import { test, before, after } from 'node:test';
import { randomUUID } from 'node:crypto';
import 'dotenv/config';

const BASE_URL = 'http://localhost:3000/api/v1';

let token;
let savingsPurposeId;

// Generate unique account names
const testId = randomUUID();

// Authenticate before testing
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

    // Retrieve savings purpose
    const purposesResponse = await fetch(
        `${BASE_URL}/accounts/purposes`,
        {
            headers: {
                Authorization: `Bearer ${token}`
            }
        }
    );

    const purposes = await purposesResponse.json();

    if (!purposesResponse.ok || !Array.isArray(purposes.data)) {
        throw new Error('Failed to retrieve account purposes');
    }

    savingsPurposeId = purposes.data.find(
        purpose => purpose.code === 'SAVINGS' && purpose.is_default
    )?.id;

    if (!savingsPurposeId) {
        throw new Error('Savings purpose not found');
    }
});

// Reusable account creation request
const submitAccount = async (account) => {

    const response = await fetch(`${BASE_URL}/accounts`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(account)
    });

    const result = await response.json();

    return { response, result };
};

// 1. Create cash account
test('Create cash account', async () => {

    const { response, result } = await submitAccount({
        name: `My Wallet ${testId}`,
        money_type_id: 1,
        opening_balance: '50000'
    });

    if (response.status !== 201) {
        throw new Error(`Cash account failed: ${result.message}`);
    }

    if (!result.data?.id) {
        throw new Error('Account ID missing');
    }

    if (Number(result.data.opening_balance) !== 50000) {
        throw new Error('Incorrect opening balance');
    }

    console.table(result.data);
});

// 2. Create bank account
test('Create bank account', async () => {

    const { response, result } = await submitAccount({
        name: `CRDB Savings ${testId}`,
        money_type_id: 2,
        account_purpose_id: savingsPurposeId,
        provider_name: 'CRDB',
        account_number: '015000000001',
        currency: 'TZS',
        opening_balance: '500000',
        description: 'Integration test savings account'
    });

    if (response.status !== 201) {
        throw new Error(`Bank account failed: ${result.message}`);
    }

    if (result.data.account_purpose_id !== savingsPurposeId) {
        throw new Error('Incorrect account purpose');
    }

    console.table(result.data);
});

// 3. Create mobile money account
test('Create mobile money account', async () => {

    const { response, result } = await submitAccount({
        name: `M-Pesa ${testId}`,
        money_type_id: 3,
        provider_name: 'Vodacom',
        mobile_number: '0750000000',
        opening_balance: '25000'
    });

    if (response.status !== 201) {
        throw new Error(`Mobile money account failed: ${result.message}`);
    }

    console.table(result.data);
});

// 4. Reject duplicate account names
test('Reject duplicate account name', async () => {

    const account = {
        name: `Duplicate ${testId}`,
        money_type_id: 1
    };

    const first = await submitAccount(account);

    if (first.response.status !== 201) {
        throw new Error(first.result.message);
    }

    const { response } = await submitAccount({
        ...account,
        name: `  ${account.name.toUpperCase()}  `
    });

    if (response.status !== 409) {
        throw new Error(`Expected HTTP 409, received ${response.status}`);
    }
});

// 5. Reject invalid money type
test('Reject invalid money type', async () => {

    const { response } = await submitAccount({
        name: `Invalid type ${testId}`,
        money_type_id: 999
    });

    if (response.status !== 400) {
        throw new Error(`Expected HTTP 400, received ${response.status}`);
    }
});

// 6. Reject negative opening balance
test('Reject negative opening balance', async () => {

    const { response } = await submitAccount({
        name: `Negative balance ${testId}`,
        money_type_id: 1,
        opening_balance: '-50000'
    });

    if (response.status !== 400) {
        throw new Error(`Expected HTTP 400, received ${response.status}`);
    }
});

// 7. Reject nonexistent account purpose
test('Reject nonexistent account purpose', async () => {

    const { response } = await submitAccount({
        name: `Invalid purpose ${testId}`,
        money_type_id: 2,
        account_purpose_id: randomUUID()
    });

    if (response.status !== 400) {
        throw new Error(`Expected HTTP 400, received ${response.status}`);
    }
});

// 8. Reject unauthenticated account creation
test('Reject account creation without token', async () => {

    const response = await fetch(`${BASE_URL}/accounts`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            name: `Unauthorized ${testId}`,
            money_type_id: 1
        })
    });

    if (response.status !== 401) {
        throw new Error(`Expected HTTP 401, received ${response.status}`);
    }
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
