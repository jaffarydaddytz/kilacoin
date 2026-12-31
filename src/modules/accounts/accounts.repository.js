import { pool } from "../../config/database.js";

//Retrieve all available money types
export const findMoneyTypes = async () => {
  const results = await pool.query(
    "SELECT id, code, name, description FROM money_types ORDER BY id ASC",
  );
  return results.rows;
};

//Retrieve default and user-defined account purposes
export const findAccountPurposes = async (userId) => {
  const result = await pool.query(
    "SELECT id, code, name, description, is_savings, (user_id IS NULL) AS is_default FROM account_purposes WHERE is_active=TRUE AND (user_id IS NULL  OR user_id =$1) ORDER BY is_default  DESC, name ASC",
    [userId],
  );
  return result.rows;
};


//Retrieve a users account by name
export const findAccountByName = async (userId, name) =>{
  const result = await pool.query(
    'SELECT id, name, status from accounts WHERE user_id =$1 AND LOWER(TRIM(name))= LOWER(TRIM($2))', [userId, name]
  );

  return result.rows[0] || null;
}

//Find an active default or user-owned purpose
export const findAccountPurposeById = async(userId, purposeId) =>{
  const result = await pool.query(
    'SELECT id, name, code, is_savings FROM account_purposes WHERE id=$1 AND is_active =TRUE AND (user_id IS NULL OR user_id =$2)', [purposeId, userId]
  )

  return result.rows[0] || null;
}

//create a new financial account
// Create a new financial account
export const createAccount = async (userId, account) => {

    const result = await pool.query(
        `INSERT INTO accounts (
            user_id,
            money_type_id,
            account_purpose_id,
            name,
            provider_name,
            account_number,
            mobile_number,
            currency,
            opening_balance,
            opening_balance_date,
            description
        )
        VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            COALESCE(
                $8,
                (SELECT currency FROM user_settings WHERE user_id = $1),
                'TZS'
            ),
            $9,
            COALESCE($10::date, CURRENT_DATE),
            $11
        )
        RETURNING
            id,
            money_type_id,
            account_purpose_id,
            name,
            provider_name,
            account_number,
            mobile_number,
            currency,
            opening_balance,
            opening_balance_date,
            description,
            status,
            created_at`,
        [
            userId,
            account.money_type_id,
            account.account_purpose_id ?? null,
            account.name,
            account.provider_name ?? null,
            account.account_number ?? null,
            account.mobile_number ?? null,
            account.currency ?? null,
            account.opening_balance ?? 0,
            account.opening_balance_date ?? null,
            account.description ?? null
        ]
    );

    return result.rows[0];
};
// Retrieve active financial accounts and their current balances
export const findUserAccounts = async (userId, status = 'ACTIVE') => {

    const result = await pool.query(
        `SELECT
            a.id,
            a.name,
            a.money_type_id,
            mt.code AS money_type_code,
            mt.name AS money_type_name,
            a.account_purpose_id,
            ap.name AS account_purpose_name,
            ap.is_savings,
            a.provider_name,
            a.currency,
            a.opening_balance,
            TO_CHAR(
                a.opening_balance_date,
                'YYYY-MM-DD'
            ) AS opening_balance_date,
            ab.current_balance,
            a.description,
            a.status,
            a.created_at,
            a.updated_at

        FROM accounts a

        INNER JOIN money_types mt
            ON mt.id = a.money_type_id

        LEFT JOIN account_purposes ap
            ON ap.id = a.account_purpose_id
            AND (
                ap.user_id IS NULL
                OR ap.user_id = a.user_id
            )

        INNER JOIN v_account_balances ab
            ON ab.account_id = a.id
            AND ab.user_id = a.user_id

        WHERE a.user_id = $1
        AND a.status = $2

        ORDER BY a.created_at DESC, a.id DESC`,
        [userId, status]
    );

    return result.rows;
};


// Retrieve an individual financial account belonging to the user
export const findAccountById = async (userId, accountId) => {

    const result = await pool.query(
        `SELECT
            a.id,
            a.name,
            a.money_type_id,
            mt.code AS money_type_code,
            mt.name AS money_type_name,
            a.account_purpose_id,
            ap.name AS account_purpose_name,
            ap.is_savings,
            a.provider_name,
            a.account_number,
            a.mobile_number,
            a.currency,
            a.opening_balance,
            TO_CHAR(
                a.opening_balance_date,
                'YYYY-MM-DD'
            ) AS opening_balance_date,
            ab.current_balance,
            a.description,
            a.status,
            a.created_at,
            a.updated_at,
            a.archived_at

        FROM accounts a

        INNER JOIN money_types mt
            ON mt.id = a.money_type_id

        LEFT JOIN account_purposes ap
            ON ap.id = a.account_purpose_id
            AND (
                ap.user_id IS NULL
                OR ap.user_id = a.user_id
            )

        INNER JOIN v_account_balances ab
            ON ab.account_id = a.id
            AND ab.user_id = a.user_id

        WHERE a.user_id = $1
        AND a.id = $2`,

        [userId, accountId]
    );

    return result.rows[0] || null;
};


// Check whether an account has financial dependencies
export const hasAccountDependencies = async (
    userId,
    accountId,
    client = pool
) => {

    const result = await client.query(
        `SELECT EXISTS (

            -- Financial transaction entries
            SELECT 1
            FROM transaction_entries
            WHERE user_id = $1
            AND account_id = $2

            UNION ALL

            -- Income receipts
            SELECT 1
            FROM income_receipts
            WHERE user_id = $1
            AND receiving_account_id = $2

            UNION ALL

            -- Money binders
            SELECT 1
            FROM money_binders
            WHERE user_id = $1
            AND account_id = $2

            UNION ALL

            -- Allocation destinations
            SELECT 1
            FROM allocation_destinations
            WHERE user_id = $1
            AND linked_account_id = $2

            UNION ALL

            -- Budgets
            SELECT 1
            FROM budgets
            WHERE user_id = $1
            AND account_id = $2

            UNION ALL

            -- Financial goals
            SELECT 1
            FROM goals
            WHERE user_id = $1
            AND linked_account_id = $2

            UNION ALL

            -- Account reconciliations
            SELECT 1
            FROM reconciliations
            WHERE user_id = $1
            AND account_id = $2

        ) AS has_dependencies`,

        [userId, accountId]
    );

    return result.rows[0].has_dependencies;
};


// Update an existing financial account
export const updateAccount = async (
    userId,
    accountId,
    accountData
) => {

    // Obtain a dedicated database connection
    const client = await pool.connect();

    try {

        // Start database transaction
        await client.query('BEGIN');

        // Retrieve and lock the account during modification
        const existingAccount = await client.query(
            `SELECT
                id,
                name,
                money_type_id,
                opening_balance,
                status
             FROM accounts
             WHERE user_id = $1
             AND id = $2
             FOR UPDATE`,
            [userId, accountId]
        );

        const account = existingAccount.rows[0];

        // Verify account ownership and existence
        if (!account) {
            const error = new Error('Account not found');
            error.statusCode = 404;
            throw error;
        }

        // Prevent modification of archived accounts
        if (account.status !== 'ACTIVE') {
            const error = new Error('Archived accounts cannot be edited');
            error.statusCode = 409;
            throw error;
        }

        // Define permitted database columns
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

        // Reject empty or unsupported updates
        const fields = Object.keys(accountData);

        if (
            fields.length === 0 ||
            fields.some(field => !allowedFields.includes(field))
        ) {
            const error = new Error('Invalid account update fields');
            error.statusCode = 400;
            throw error;
        }

        // Determine whether protected financial values are changing
        const moneyTypeChanged =
            Object.hasOwn(accountData, 'money_type_id') &&
            accountData.money_type_id !== account.money_type_id;

        let openingBalanceChanged = false;

        // Compare monetary values using PostgreSQL decimal precision
        if (Object.hasOwn(accountData, 'opening_balance')) {

            const comparison = await client.query(
                `SELECT $1::numeric IS DISTINCT FROM $2::numeric
                 AS changed`,
                [
                    accountData.opening_balance,
                    account.opening_balance
                ]
            );

            openingBalanceChanged = comparison.rows[0].changed;
        }

        // Restrict financial corrections after activity
        if (moneyTypeChanged || openingBalanceChanged) {

            const hasDependencies = await hasAccountDependencies(
                userId,
                accountId,
                client
            );

            if (hasDependencies) {
                const error = new Error(
                    'Money type and opening balance cannot be changed after financial activity'
                );

                error.statusCode = 409;
                throw error;
            }
        }

        // Verify ownership and availability of a new account purpose
        if (accountData.account_purpose_id != null) {

            const purpose = await client.query(
                `SELECT id
                 FROM account_purposes
                 WHERE id = $1
                 AND is_active = TRUE
                 AND (user_id IS NULL OR user_id = $2)
                 FOR SHARE`,
                [accountData.account_purpose_id, userId]
            );

            if (!purpose.rows.length) {
                const error = new Error('Invalid account purpose');
                error.statusCode = 400;
                throw error;
            }
        }

        // Prepare dynamic update statement
        const updates = [];
        const values = [];

        // Include only explicitly supplied permitted fields
        for (const field of fields) {

            values.push(accountData[field]);

            updates.push(
                `${field} = $${values.length}`
            );
        }

        // Automatically refresh modification time
        updates.push('updated_at = NOW()');

        // Append ownership parameters
        values.push(userId);
        values.push(accountId);

        // Update financial account
        const result = await client.query(
            `UPDATE accounts
             SET ${updates.join(', ')}
             WHERE user_id = $${values.length - 1}
             AND id = $${values.length}
             AND status = 'ACTIVE'
             RETURNING
                id,
                name,
                money_type_id,
                account_purpose_id,
                provider_name,
                account_number,
                mobile_number,
                currency,
                opening_balance,
                TO_CHAR(
                    opening_balance_date,
                    'YYYY-MM-DD'
                ) AS opening_balance_date,
                description,
                status,
                updated_at`,
            values
        );

        // Commit successful changes
        await client.query('COMMIT');

        return result.rows[0];

    } catch (error) {

        // Undo unsuccessful changes
        await client.query('ROLLBACK');

        // Handle duplicate account names
        if (
            error.code === '23505' &&
            error.constraint === 'uq_accounts_user_name'
        ) {
            const duplicateError = new Error(
                'Account name already exists'
            );

            duplicateError.statusCode = 409;
            throw duplicateError;
        }

        throw error;

    } finally {

        // Return connection to the database pool
        client.release();
    }
};

// Identify active dependencies preventing account archiving
export const findAccountArchiveBlockers = async (
    userId,
    accountId,
    client = pool
) => {

    const result = await client.query(
        `SELECT 'MONEY_BINDER' AS dependency
         WHERE EXISTS (
            SELECT 1
            FROM money_binders
            WHERE user_id = $1
            AND account_id = $2
            AND status = 'ACTIVE'
         )

         UNION ALL

         SELECT 'ALLOCATION_DESTINATION'
         WHERE EXISTS (
            SELECT 1
            FROM allocation_destinations
            WHERE user_id = $1
            AND linked_account_id = $2
            AND status = 'ACTIVE'
         )

         UNION ALL

         SELECT 'SAVINGS_GOAL'
         WHERE EXISTS (
            SELECT 1
            FROM goals
            WHERE user_id = $1
            AND linked_account_id = $2
            AND status IN ('ACTIVE', 'PAUSED')
         )

         UNION ALL

         SELECT 'BUDGET'
         WHERE EXISTS (
            SELECT 1
            FROM budgets
            WHERE user_id = $1
            AND account_id = $2
            AND status = 'ACTIVE'
         )

         UNION ALL

         SELECT 'PENDING_RECONCILIATION'
         WHERE EXISTS (
            SELECT 1
            FROM reconciliations
            WHERE user_id = $1
            AND account_id = $2
            AND status = 'REVIEW'
         )`,
        [userId, accountId]
    );

    return result.rows.map(row => row.dependency);
};

// Archive an existing financial account
export const archiveAccount = async (userId, accountId) => {

    const client = await pool.connect();

    try {

        // Start database transaction
        await client.query('BEGIN');

        // Retrieve and lock the account
        const result = await client.query(
            `SELECT id, name, status, archived_at
             FROM accounts
             WHERE user_id = $1
             AND id = $2
             FOR UPDATE`,
            [userId, accountId]
        );

        const account = result.rows[0];

        // Verify account ownership and existence
        if (!account) {
            const error = new Error('Account not found');
            error.statusCode = 404;
            throw error;
        }

        // Prevent repeated archiving
        if (account.status === 'ARCHIVED') {
            const error = new Error('Account is already archived');
            error.statusCode = 409;
            throw error;
        }

        // Retrieve and verify current account balance
        const balanceResult = await client.query(
            `SELECT
                current_balance,
                currency,
                current_balance = 0 AS is_zero
             FROM v_account_balances
             WHERE user_id = $1
             AND account_id = $2`,
            [userId, accountId]
        );

        const balance = balanceResult.rows[0];

        if (!balance) {
            throw new Error('Account balance unavailable');
        }

        // Reject accounts with nonzero balances
        if (!balance.is_zero) {

            const error = new Error(
                `Account balance must be zero before archiving. Current balance: ${balance.currency} ${balance.current_balance}`
            );

            error.statusCode = 409;
            throw error;
        }

        // Check active financial dependencies
        const blockers = await findAccountArchiveBlockers(
            userId,
            accountId,
            client
        );

        if (blockers.length > 0) {

            const error = new Error(
                'Account has active financial dependencies'
            );

            error.statusCode = 409;
            error.dependencies = blockers;

            throw error;
        }

        // Archive the financial account
        const archived = await client.query(
            `UPDATE accounts
             SET status = 'ARCHIVED',
                 archived_at = NOW(),
                 updated_at = NOW()
             WHERE user_id = $1
             AND id = $2
             AND status = 'ACTIVE'
             RETURNING
                id,
                name,
                status,
                archived_at,
                updated_at`,
            [userId, accountId]
        );

        const archivedAccount = archived.rows[0];

        if (!archivedAccount) {
            throw new Error('Account archiving failed');
        }

        // Record account archiving history
        await client.query(
            `INSERT INTO audit_logs (
                user_id,
                action,
                entity_type,
                entity_id,
                previous_data,
                new_data
            )
            VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                userId,
                'ACCOUNT_ARCHIVED',
                'ACCOUNT',
                accountId,
                JSON.stringify({
                    status: account.status,
                    archived_at: account.archived_at
                }),
                JSON.stringify({
                    status: archivedAccount.status,
                    archived_at: archivedAccount.archived_at
                })
            ]
        );

        // Save changes
        await client.query('COMMIT');

        return archivedAccount;

    } catch (error) {

        await client.query('ROLLBACK');
        throw error;

    } finally {

        client.release();
    }
};

// Restore a previously archived financial account
export const restoreAccount = async (userId, accountId) => {

    const client = await pool.connect();

    try {

        // Start database transaction
        await client.query('BEGIN');

        // Retrieve and lock the account
        const result = await client.query(
            `SELECT id, name, status, archived_at
             FROM accounts
             WHERE user_id = $1
             AND id = $2
             FOR UPDATE`,
            [userId, accountId]
        );

        const account = result.rows[0];

        // Verify account ownership and existence
        if (!account) {
            const error = new Error('Account not found');
            error.statusCode = 404;
            throw error;
        }

        // Prevent restoration of active accounts
        if (account.status === 'ACTIVE') {
            const error = new Error('Account is already active');
            error.statusCode = 409;
            throw error;
        }

        // Restore archived account
        const restored = await client.query(
            `UPDATE accounts
             SET status = 'ACTIVE',
                 archived_at = NULL,
                 updated_at = NOW()
             WHERE user_id = $1
             AND id = $2
             AND status = 'ARCHIVED'
             RETURNING
                id,
                name,
                status,
                archived_at,
                updated_at`,
            [userId, accountId]
        );

        const restoredAccount = restored.rows[0];

        if (!restoredAccount) {
            throw new Error('Account restoration failed');
        }

        // Record account restoration history
        await client.query(
            `INSERT INTO audit_logs (
                user_id,
                action,
                entity_type,
                entity_id,
                previous_data,
                new_data
            )
            VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                userId,
                'ACCOUNT_RESTORED',
                'ACCOUNT',
                accountId,
                JSON.stringify({
                    status: account.status,
                    archived_at: account.archived_at
                }),
                JSON.stringify({
                    status: restoredAccount.status,
                    archived_at: null
                })
            ]
        );

        // Save changes
        await client.query('COMMIT');

        return restoredAccount;

    } catch (error) {

        await client.query('ROLLBACK');
        throw error;

    } finally {

        client.release();
    }
};


// Retrieve account transactions with running balances
export const findAccountHistory = async (
    userId,
    accountId,
    limit,
    offset
) => {

    const result = await pool.query(
        `WITH movements AS (

            SELECT
                t.id AS transaction_id,
                te.id AS entry_id,
                t.transaction_type,
                t.description,
                t.reference_number,
                t.transaction_date,
                t.transaction_time,
                t.transaction_timezone,
                t.recorded_at,
                t.status,
                te.currency,
                te.signed_amount,

                CASE
                    WHEN te.signed_amount > 0
                    THEN te.signed_amount
                    ELSE 0
                END AS money_in,

                CASE
                    WHEN te.signed_amount < 0
                    THEN ABS(te.signed_amount)
                    ELSE 0
                END AS money_out,

                a.opening_balance +

                SUM(te.signed_amount) OVER (
                    ORDER BY
                        t.transaction_date,
                        t.transaction_time NULLS FIRST,
                        t.recorded_at,
                        te.id
                    ROWS BETWEEN UNBOUNDED PRECEDING
                    AND CURRENT ROW
                ) AS running_balance

            FROM transaction_entries te

            INNER JOIN transactions t
                ON t.id = te.transaction_id
                AND t.user_id = te.user_id

            INNER JOIN accounts a
                ON a.id = te.account_id
                AND a.user_id = te.user_id

            WHERE te.user_id = $1
            AND te.account_id = $2
            AND t.status = 'POSTED'
        )

        SELECT
            transaction_id,
            entry_id,
            transaction_type,
            description,
            reference_number,
            TO_CHAR(
                movements.transaction_date,
                'YYYY-MM-DD'
            ) AS transaction_date,
            transaction_time,
            transaction_timezone,
            recorded_at,
            status,
            currency,
            signed_amount,
            money_in,
            money_out,
            running_balance - signed_amount AS previous_balance,
            running_balance

        FROM movements

        ORDER BY
            movements.transaction_date DESC,
            transaction_time DESC NULLS LAST,
            recorded_at DESC,
            entry_id DESC

        LIMIT $3 OFFSET $4`,
        [userId, accountId, limit, offset]
    );

    return result.rows;
};
