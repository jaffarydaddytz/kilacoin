import {
    findMoneyTypes,
    findAccountPurposes,
    findAccountByName,
    findAccountPurposeById,
    createAccount,
    findUserAccounts,
    findAccountById,
    updateAccount,
    archiveAccount,
    restoreAccount,
    findAccountHistory
} from './accounts.repository.js';

//Get money services
export const getMoneyTypes = async () =>{
    return findMoneyTypes();
};

//Get account purposes available to the authenticated user
export const getAccountPurposes = async (userId)=>{
    return findAccountPurposes(userId);
}

//create a financial account
export const createUserAccount = async(userId, account)=>{
    //validate request body
        if (!account || typeof account !== 'object' || Array.isArray(account)) {
        const error = new Error('Invalid account data');
        error.statusCode = 400;
        throw error;
    }

        // Extract account details
    const {
        name,
        money_type_id,
        account_purpose_id,
        provider_name,
        account_number,
        mobile_number,
        currency,
        opening_balance,
        opening_balance_date,
        description
    } = account;

        // Validate account name
    if (typeof name !== 'string' || !name.trim()) {
        const error = new Error('Account name is required');
        error.statusCode = 400;
        throw error;
    }

        // Validate account name length
    if (name.trim().length > 150) {
        const error = new Error('Account name exceeds 150 characters');
        error.statusCode = 400;
        throw error;
    }

        // Validate money type ID
    if (!Number.isInteger(money_type_id) || money_type_id <= 0) {
        const error = new Error('A valid money type is required');
        error.statusCode = 400;
        throw error;
    }

        // Validate optional account purpose UUID
    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
        account_purpose_id != null &&
        (
            typeof account_purpose_id !== 'string' ||
            !uuidPattern.test(account_purpose_id)
        )
    ) {
        const error = new Error('Invalid account purpose ID');
        error.statusCode = 400;
        throw error;
    }

     // Validate optional text fields
    const optionalFields = [
        [provider_name, 150, 'Provider name'],
        [account_number, 100, 'Account number'],
        [mobile_number, 30, 'Mobile number'],
        [description, 2000, 'Description']
    ];

    for (const [value, maxLength, field] of optionalFields) {
        if (
            value != null &&
            (typeof value !== 'string' || value.trim().length > maxLength)
        ) {
            const error = new Error(`Invalid ${field.toLowerCase()}`);
            error.statusCode = 400;
            throw error;
        }
    }

    // Validate optional currency code
    if (
        currency != null &&
        (
            typeof currency !== 'string' ||
            !/^[A-Za-z]{3}$/.test(currency.trim())
        )
    ) {
        const error = new Error('Invalid currency code');
        error.statusCode = 400;
        throw error;
    }

     // Validate opening balance
    const balance = opening_balance ?? '0';

      if (
        !['number', 'string'].includes(typeof balance) ||
        !/^\d{1,15}(\.\d{1,4})?$/.test(String(balance))
    ) {
        const error = new Error('Invalid opening balance');
        error.statusCode = 400;
        throw error;
    }

    // Validate opening balance date
    if (opening_balance_date != null) {

        const date = new Date(opening_balance_date);

        if (
            typeof opening_balance_date !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(opening_balance_date) ||
            Number.isNaN(date.getTime()) ||
            date.toISOString().slice(0, 10) !== opening_balance_date
        ) {
            const error = new Error('Invalid opening balance date');
            error.statusCode = 400;
            throw error;
        }
    }

     // Check whether account name already exists
    const existingAccount = await findAccountByName(
        userId,
        name.trim()
    );

    if (existingAccount) {
        const error = new Error('Account name already exists');
        error.statusCode = 409;
        throw error;
    }

     // Verify that money type exists
    const moneyTypes = await findMoneyTypes();

    const validMoneyType = moneyTypes.some(
        type => type.id === money_type_id
    );

      if (!validMoneyType) {
        const error = new Error('Money type does not exist');
        error.statusCode = 400;
        throw error;
    }

     // Verify account purpose ownership and availability
    if (account_purpose_id != null) {

        const purpose = await findAccountPurposeById(
            userId,
            account_purpose_id
        );

        if (!purpose) {
            const error = new Error('Invalid account purpose');
            error.statusCode = 400;
            throw error;
        }
    }

    // Prepare normalized account data
    const accountData = {
        name: name.trim(),
        money_type_id,
        account_purpose_id: account_purpose_id ?? null,
        provider_name: provider_name?.trim() || null,
        account_number: account_number?.trim() || null,
        mobile_number: mobile_number?.trim() || null,
        currency: currency?.trim().toUpperCase() || null,
        opening_balance: String(balance),
        opening_balance_date: opening_balance_date ?? null,
        description: description?.trim() || null
    };

    // Insert financial account
    try {
        return await createAccount(userId, accountData);

    } catch (error) {

        // Handle concurrent duplicate account creation
        if (
            error.code === '23505' &&
            error.constraint === 'uq_accounts_user_name'
        ) {
            const duplicateError = new Error('Account name already exists');
            duplicateError.statusCode = 409;
            throw duplicateError;
        }

        throw error;
    };
}


    // Retrieve financial accounts and balance summaries
export const getUserAccounts = async (userId, status = 'ACTIVE') => {

    // Validate requested account status
    if (
        typeof status !== 'string' ||
        !['ACTIVE', 'ARCHIVED'].includes(status.toUpperCase())
    ) {
        const error = new Error('Invalid account status');
        error.statusCode = 400;
        throw error;
    }

    status = status.toUpperCase();

    // Retrieve accounts belonging to the authenticated user
    const accounts = await findUserAccounts(userId, status);

    // Store total balances grouped by currency
    const balances = new Map();

    // Calculate balances using exact four-decimal precision
    for (const account of accounts) {

        const currency = account.currency;

        // PostgreSQL NUMERIC values are returned as strings
        const amount = account.current_balance;

        // Separate whole and decimal portions
        const [whole, fraction = ''] = amount.split('.');

        // Convert to scaled integer to avoid floating-point errors
        const scaledAmount = BigInt(
            whole + fraction.padEnd(4, '0')
        );

        // Accumulate balance for the current currency
        const currentTotal = balances.get(currency) ?? 0n;

        balances.set(currency, currentTotal + scaledAmount);
    }

    // Prepare currency summaries
    const totalBalances = [];

    for (const [currency, amount] of balances) {

        const negative = amount < 0n;
        const absolute = negative ? -amount : amount;

        const whole = absolute / 10000n;
        const fraction = (absolute % 10000n)
            .toString()
            .padStart(4, '0');

        totalBalances.push({
            currency,
            total_balance:
                `${negative ? '-' : ''}${whole}.${fraction}`
        });
    }

    // Return accounts and financial summary
    return {
        total_accounts: accounts.length,
        total_balances: totalBalances,
        accounts
    };
};


// Retrieve individual financial account
export const getUserAccountById = async (userId, accountId) => {

    // Validate account UUID
    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
        typeof accountId !== 'string' ||
        !uuidPattern.test(accountId)
    ) {
        const error = new Error('Invalid account ID');
        error.statusCode = 400;
        throw error;
    }

    // Retrieve account belonging to authenticated user
    const account = await findAccountById(userId, accountId);

    // Check whether the account exists
    if (!account) {
        const error = new Error('Account not found');
        error.statusCode = 404;
        throw error;
    }

    return account;
};












// Update an existing financial account
export const updateUserAccount = async (userId, accountId, account) => {

    // Validate UUID format
    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    // Validate account ID
    if (
        typeof accountId !== 'string' ||
        !uuidPattern.test(accountId)
    ) {
        const error = new Error('Invalid account ID');
        error.statusCode = 400;
        throw error;
    }

    // Validate request body
    if (
        !account ||
        typeof account !== 'object' ||
        Array.isArray(account)
    ) {
        const error = new Error('Invalid account data');
        error.statusCode = 400;
        throw error;
    }

    // Define editable account fields
    const allowedFields = [
        'name',
        'account_purpose_id',
        'provider_name',
        'account_number',
        'mobile_number',
        'description',
        'money_type_id',
        'opening_balance'
    ];

    // Retrieve submitted field names
    const submittedFields = Object.keys(account);

    // Reject empty update requests
    if (submittedFields.length === 0) {
        const error = new Error('Provide at least one field to update');
        error.statusCode = 400;
        throw error;
    }

    // Reject unauthorized or unknown fields
    for (const field of submittedFields) {

        if (!allowedFields.includes(field)) {
            const error = new Error(`Field '${field}' cannot be updated`);
            error.statusCode = 400;
            throw error;
        }
    }

    // Prepare validated account data
    const accountData = {};

    // Validate account name if supplied
    if (Object.hasOwn(account, 'name')) {

        if (
            typeof account.name !== 'string' ||
            !account.name.trim() ||
            account.name.trim().length > 150
        ) {
            const error = new Error('Invalid account name');
            error.statusCode = 400;
            throw error;
        }

        accountData.name = account.name.trim();
    }

    // Validate account purpose if supplied
    if (Object.hasOwn(account, 'account_purpose_id')) {

        const purposeId = account.account_purpose_id;

        if (
            purposeId !== null &&
            (
                typeof purposeId !== 'string' ||
                !uuidPattern.test(purposeId)
            )
        ) {
            const error = new Error('Invalid account purpose ID');
            error.statusCode = 400;
            throw error;
        }

        accountData.account_purpose_id = purposeId;
    }

    // Define optional text fields and maximum lengths
    const optionalFields = [
        ['provider_name', 150, 'Provider name'],
        ['account_number', 100, 'Account number'],
        ['mobile_number', 30, 'Mobile number'],
        ['description', 2000, 'Description']
    ];

    // Validate only supplied optional fields
    for (const [field, maxLength, label] of optionalFields) {

        if (!Object.hasOwn(account, field)) {
            continue;
        }

        const value = account[field];

        // Allow users to remove optional information
        if (value === null) {
            accountData[field] = null;
            continue;
        }

        // Validate text format and length
        if (
            typeof value !== 'string' ||
            value.trim().length > maxLength
        ) {
            const error = new Error(`Invalid ${label.toLowerCase()}`);
            error.statusCode = 400;
            throw error;
        }

        // Normalize empty strings to null
        accountData[field] = value.trim() || null;
    }

    // Validate opening balance if supplied
    if (Object.hasOwn(account, 'opening_balance')) {

        const balance = account.opening_balance;

        if (
            !['number', 'string'].includes(typeof balance) ||
            !/^\d{1,15}(\.\d{1,4})?$/.test(String(balance))
        ) {
            const error = new Error('Invalid opening balance');
            error.statusCode = 400;
            throw error;
        }

        accountData.opening_balance = String(balance);
    }

    // Validate money type if supplied
    if (Object.hasOwn(account, 'money_type_id')) {

        const moneyTypeId = account.money_type_id;

        if (
            !Number.isInteger(moneyTypeId) ||
            moneyTypeId <= 0
        ) {
            const error = new Error('Invalid money type');
            error.statusCode = 400;
            throw error;
        }

        // Verify money type exists
        const moneyTypes = await findMoneyTypes();

        const validMoneyType = moneyTypes.some(
            type => type.id === moneyTypeId
        );

        if (!validMoneyType) {
            const error = new Error('Money type does not exist');
            error.statusCode = 400;
            throw error;
        }

        accountData.money_type_id = moneyTypeId;
    }

    // Update account through the repository
    return updateAccount(userId, accountId, accountData);
};


// Validate financial account ID
const validateAccountId = (accountId) => {

    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
        typeof accountId !== 'string' ||
        !uuidPattern.test(accountId)
    ) {
        const error = new Error('Invalid account ID');
        error.statusCode = 400;
        throw error;
    }
};


// Archive an existing financial account
export const archiveUserAccount = async (userId, accountId) => {

    // Validate account ID
    validateAccountId(accountId);

    // Archive account through repository
    return archiveAccount(userId, accountId);
};


// Restore an archived financial account
export const restoreUserAccount = async (userId, accountId) => {

    // Validate account ID
    validateAccountId(accountId);

    // Restore account through repository
    return restoreAccount(userId, accountId);
};


// Retrieve financial account transaction history
export const getAccountHistory = async (
    userId,
    accountId,
    query = {}
) => {

    // Validate account UUID
    validateAccountId(accountId);

    // Validate pagination
    const page = query.page ?? '1';
    const limit = query.limit ?? '20';

    if (
        typeof page !== 'string' ||
        typeof limit !== 'string' ||
        !/^[1-9][0-9]*$/.test(page) ||
        !/^[1-9][0-9]*$/.test(limit) ||
        Number(page) > 1000000 ||
        Number(limit) > 100
    ) {
        const error = new Error('Invalid pagination parameters');
        error.statusCode = 400;
        throw error;
    }

    const pageNumber = Number(page);
    const pageSize = Number(limit);

    const offset = (pageNumber - 1) * pageSize;

    // Verify ownership and retrieve account information
    const account = await findAccountById(userId, accountId);

    if (!account) {
        const error = new Error('Account not found');
        error.statusCode = 404;
        throw error;
    }

    // Retrieve one additional entry to detect another page
    const entries = await findAccountHistory(
        userId,
        accountId,
        pageSize + 1,
        offset
    );

    return {
        account: {
            id: account.id,
            name: account.name,
            status: account.status,
            currency: account.currency,
            opening_balance: account.opening_balance,
            opening_balance_date: account.opening_balance_date,
            current_balance: account.current_balance
        },

        pagination: {
            page: pageNumber,
            limit: pageSize,
            has_next_page: entries.length > pageSize
        },

        transactions: entries.slice(0, pageSize)
    };
};
