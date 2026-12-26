BEGIN;

-- ============================================================
-- KILACOIN DATABASE SCHEMA
-- Plotbase Technologies Co. Ltd
-- PostgreSQL 18
-- ============================================================


-- ============================================================
-- 01. USERS
-- ============================================================

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone_number VARCHAR(30),
    password_hash TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    email_verified_at TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_users_status
        CHECK (status IN (
            'ACTIVE',
            'INACTIVE',
            'SUSPENDED'
        ))
);

CREATE UNIQUE INDEX uq_users_email
    ON users (LOWER(email));


-- ============================================================
-- 02. USER SESSIONS
-- ============================================================

CREATE TABLE user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_id UUID NOT NULL UNIQUE,
    device_information TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,

    CONSTRAINT chk_sessions_expiration
        CHECK (expires_at > created_at)
);


-- ============================================================
-- 03. PASSWORD RESET TOKENS
-- ============================================================

CREATE TABLE password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_password_reset_expiration
        CHECK (expires_at > created_at)
);


-- ============================================================
-- 04. EMAIL VERIFICATION TOKENS
-- ============================================================

CREATE TABLE email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_email_verification_expiration
        CHECK (expires_at > created_at)
);


-- ============================================================
-- 05. USER SETTINGS
-- ============================================================

CREATE TABLE user_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id),
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    timezone VARCHAR(100) NOT NULL
        DEFAULT 'Africa/Dar_es_Salaam',
    language VARCHAR(10) NOT NULL DEFAULT 'en',
    date_format VARCHAR(30) NOT NULL DEFAULT 'DD/MM/YYYY',
    time_format VARCHAR(10) NOT NULL DEFAULT '24h',
    financial_cycle_start_day SMALLINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_settings_currency
        CHECK (currency ~ '^[A-Z]{3}$'),

    CONSTRAINT chk_settings_language
        CHECK (language IN ('en', 'sw')),

    CONSTRAINT chk_settings_time_format
        CHECK (time_format IN ('12h', '24h')),

    CONSTRAINT chk_settings_cycle_day
        CHECK (financial_cycle_start_day BETWEEN 1 AND 31)
);


-- ============================================================
-- 06. MONEY TYPES
-- ============================================================

CREATE TABLE money_types (
    id SMALLINT PRIMARY KEY,
    code VARCHAR(30) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    description TEXT,

    CONSTRAINT chk_money_types_code
        CHECK (code IN (
            'CASH',
            'BANK',
            'MOBILE_MONEY'
        ))
);


-- ============================================================
-- 07. ACCOUNT PURPOSES
-- ============================================================

CREATE TABLE account_purposes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id),
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    is_savings BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE NULLS NOT DISTINCT (user_id, code)
);


-- ============================================================
-- 08. ACCOUNTS
-- ============================================================

CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    money_type_id SMALLINT NOT NULL REFERENCES money_types(id),
    account_purpose_id UUID NOT NULL REFERENCES account_purposes(id),
    name VARCHAR(150) NOT NULL,
    provider_name VARCHAR(150),
    account_number VARCHAR(100),
    mobile_number VARCHAR(30),
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archived_at TIMESTAMPTZ,

    UNIQUE (user_id, id),

    CONSTRAINT chk_accounts_currency
        CHECK (currency ~ '^[A-Z]{3}$'),

    CONSTRAINT chk_accounts_status
        CHECK (status IN ('ACTIVE', 'ARCHIVED'))
);


-- ============================================================
-- 09. CATEGORIES
-- ============================================================

CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(100) NOT NULL,
    category_type VARCHAR(20) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),

    CONSTRAINT chk_categories_type
        CHECK (category_type IN ('INCOME', 'EXPENSE')),

    CONSTRAINT chk_categories_status
        CHECK (status IN ('ACTIVE', 'ARCHIVED'))
);

CREATE UNIQUE INDEX uq_categories_user_name
    ON categories (
        user_id,
        category_type,
        LOWER(name)
    );


-- ============================================================
-- 10. CONTACTS
-- ============================================================

CREATE TABLE contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(150) NOT NULL,
    contact_type VARCHAR(20) NOT NULL DEFAULT 'INDIVIDUAL',
    phone_number VARCHAR(30),
    email VARCHAR(255),
    notes TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),

    CONSTRAINT chk_contacts_type
        CHECK (contact_type IN (
            'INDIVIDUAL',
            'ORGANIZATION'
        )),

    CONSTRAINT chk_contacts_status
        CHECK (status IN ('ACTIVE', 'ARCHIVED'))
);


-- ============================================================
-- 11. DEBTS
-- ============================================================

CREATE TABLE debts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    contact_id UUID NOT NULL,
    name VARCHAR(150) NOT NULL,
    debt_type VARCHAR(20) NOT NULL,
    original_amount NUMERIC(20,2) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    registration_type VARCHAR(20) NOT NULL DEFAULT 'NEW',
    description TEXT,
    debt_date DATE NOT NULL,
    due_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),

    FOREIGN KEY (user_id, contact_id)
        REFERENCES contacts(user_id, id),

    CONSTRAINT chk_debts_type
        CHECK (debt_type IN (
            'PAYABLE',
            'RECEIVABLE'
        )),

    CONSTRAINT chk_debts_registration
        CHECK (registration_type IN (
            'NEW',
            'EXISTING'
        )),

    CONSTRAINT chk_debts_amount
        CHECK (
            original_amount > 0
            AND original_amount <> 'NaN'::NUMERIC
        ),

    CONSTRAINT chk_debts_currency
        CHECK (currency ~ '^[A-Z]{3}$'),

    CONSTRAINT chk_debts_due_date
        CHECK (due_date IS NULL OR due_date >= debt_date)
);


-- ============================================================
-- 12. FINANCIAL PLANS
-- ============================================================

CREATE TABLE financial_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(150) NOT NULL,
    description TEXT,
    start_date DATE NOT NULL,
    end_date DATE,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    cancelled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),

    CONSTRAINT chk_plans_dates
        CHECK (end_date IS NULL OR end_date >= start_date),

    CONSTRAINT chk_plans_currency
        CHECK (currency ~ '^[A-Z]{3}$')
);


-- ============================================================
-- 13. FINANCIAL PLAN ITEMS
-- ============================================================

CREATE TABLE financial_plan_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    financial_plan_id UUID NOT NULL,
    name VARCHAR(150) NOT NULL,
    item_type VARCHAR(30) NOT NULL,
    destination_account_id UUID,
    debt_id UUID,
    planned_amount NUMERIC(20,2) NOT NULL,
    description TEXT,
    target_date DATE,
    cancelled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),

    FOREIGN KEY (user_id, financial_plan_id)
        REFERENCES financial_plans(user_id, id),

    FOREIGN KEY (user_id, destination_account_id)
        REFERENCES accounts(user_id, id),

    FOREIGN KEY (user_id, debt_id)
        REFERENCES debts(user_id, id),

    CONSTRAINT chk_plan_items_amount
        CHECK (
            planned_amount > 0
            AND planned_amount <> 'NaN'::NUMERIC
        ),

    CONSTRAINT chk_plan_items_type
        CHECK (item_type IN (
            'ACCOUNT_ALLOCATION',
            'DEBT_REPAYMENT'
        )),

    CONSTRAINT chk_plan_items_destination
        CHECK (
            (
                item_type = 'ACCOUNT_ALLOCATION'
                AND destination_account_id IS NOT NULL
                AND debt_id IS NULL
            )
            OR
            (
                item_type = 'DEBT_REPAYMENT'
                AND destination_account_id IS NULL
                AND debt_id IS NOT NULL
            )
        )
);


-- ============================================================
-- 14. BUDGETS
-- ============================================================

CREATE TABLE budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    financial_plan_item_id UUID,
    account_id UUID NOT NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    start_date DATE NOT NULL,
    end_date DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),

    FOREIGN KEY (user_id, financial_plan_item_id)
        REFERENCES financial_plan_items(user_id, id),

    FOREIGN KEY (user_id, account_id)
        REFERENCES accounts(user_id, id),

    CONSTRAINT chk_budgets_dates
        CHECK (end_date IS NULL OR end_date >= start_date),

    CONSTRAINT chk_budgets_status
        CHECK (status IN (
            'DRAFT',
            'ACTIVE',
            'CLOSED',
            'CANCELLED'
        ))
);


-- ============================================================
-- 15. BUDGET ITEMS
-- ============================================================

CREATE TABLE budget_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    budget_id UUID NOT NULL,
    category_id UUID NOT NULL,
    allocated_amount NUMERIC(20,2) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),
    UNIQUE (budget_id, category_id),

    FOREIGN KEY (user_id, budget_id)
        REFERENCES budgets(user_id, id),

    FOREIGN KEY (user_id, category_id)
        REFERENCES categories(user_id, id),

    CONSTRAINT chk_budget_items_amount
        CHECK (
            allocated_amount > 0
            AND allocated_amount <> 'NaN'::NUMERIC
        )
);


-- ============================================================
-- 16. TRANSACTIONS
-- ============================================================

CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    transaction_type VARCHAR(30) NOT NULL,
    category_id UUID,
    contact_id UUID,
    amount NUMERIC(20,2) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    description TEXT,
    reference_number VARCHAR(150),
    transaction_date DATE NOT NULL,
    transaction_time TIME,
    transaction_timezone VARCHAR(100) NOT NULL
        DEFAULT 'Africa/Dar_es_Salaam',
    occurred_at TIMESTAMPTZ,
    status VARCHAR(20) NOT NULL DEFAULT 'POSTED',
    reversal_of_id UUID,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (user_id, id),
    UNIQUE (reversal_of_id),

    FOREIGN KEY (user_id, category_id)
        REFERENCES categories(user_id, id),

    FOREIGN KEY (user_id, contact_id)
        REFERENCES contacts(user_id, id),

    FOREIGN KEY (user_id, reversal_of_id)
        REFERENCES transactions(user_id, id),

    CONSTRAINT chk_transactions_amount
        CHECK (
            amount > 0
            AND amount <> 'NaN'::NUMERIC
        ),

    CONSTRAINT chk_transactions_currency
        CHECK (currency ~ '^[A-Z]{3}$'),

    CONSTRAINT chk_transactions_type
        CHECK (transaction_type IN (
            'OPENING_BALANCE',
            'INCOME',
            'EXPENSE',
            'TRANSFER',
            'BORROWING',
            'LENDING',
            'DEBT_REPAYMENT',
            'DEBT_RECOVERY',
            'REVERSAL'
        )),

    CONSTRAINT chk_transactions_status
        CHECK (status IN ('POSTED', 'REVERSED')),

    CONSTRAINT chk_transactions_reversal
        CHECK (
            (
                transaction_type = 'REVERSAL'
                AND reversal_of_id IS NOT NULL
                AND reversal_of_id <> id
            )
            OR
            (
                transaction_type <> 'REVERSAL'
                AND reversal_of_id IS NULL
            )
        ),

    CONSTRAINT chk_transactions_category
        CHECK (
            transaction_type NOT IN ('INCOME', 'EXPENSE')
            OR category_id IS NOT NULL
        )
);


-- ============================================================
-- 17. TRANSACTION ENTRIES
-- ============================================================

CREATE TABLE transaction_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    transaction_id UUID NOT NULL,
    account_id UUID NOT NULL,
    direction VARCHAR(10) NOT NULL,
    amount NUMERIC(20,2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    FOREIGN KEY (user_id, transaction_id)
        REFERENCES transactions(user_id, id),

    FOREIGN KEY (user_id, account_id)
        REFERENCES accounts(user_id, id),

    UNIQUE (transaction_id, account_id),

    CONSTRAINT chk_transaction_entries_direction
        CHECK (direction IN ('IN', 'OUT')),

    CONSTRAINT chk_transaction_entries_amount
        CHECK (
            amount > 0
            AND amount <> 'NaN'::NUMERIC
        )
);


-- ============================================================
-- 18. TRANSACTION ALLOCATIONS
-- ============================================================

CREATE TABLE transaction_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    transaction_id UUID NOT NULL,
    financial_plan_item_id UUID,
    budget_item_id UUID,
    allocated_amount NUMERIC(20,2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    FOREIGN KEY (user_id, transaction_id)
        REFERENCES transactions(user_id, id),

    FOREIGN KEY (user_id, financial_plan_item_id)
        REFERENCES financial_plan_items(user_id, id),

    FOREIGN KEY (user_id, budget_item_id)
        REFERENCES budget_items(user_id, id),

    UNIQUE NULLS NOT DISTINCT (
        transaction_id,
        financial_plan_item_id,
        budget_item_id
    ),

    CONSTRAINT chk_transaction_allocations_amount
        CHECK (
            allocated_amount > 0
            AND allocated_amount <> 'NaN'::NUMERIC
        ),

    CONSTRAINT chk_transaction_allocations_target
        CHECK (
            (
                financial_plan_item_id IS NOT NULL
                AND budget_item_id IS NULL
            )
            OR
            (
                financial_plan_item_id IS NULL
                AND budget_item_id IS NOT NULL
            )
        )
);


-- ============================================================
-- 19. DEBT EVENTS
-- ============================================================

CREATE TABLE debt_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    debt_id UUID NOT NULL,
    transaction_id UUID,
    event_type VARCHAR(30) NOT NULL,
    amount NUMERIC(20,2) NOT NULL,
    event_date DATE NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    FOREIGN KEY (user_id, debt_id)
        REFERENCES debts(user_id, id),

    FOREIGN KEY (user_id, transaction_id)
        REFERENCES transactions(user_id, id),

    UNIQUE (transaction_id),

    CONSTRAINT chk_debt_events_amount
        CHECK (
            amount > 0
            AND amount <> 'NaN'::NUMERIC
        ),

    CONSTRAINT chk_debt_events_type
        CHECK (event_type IN (
            'ORIGINATION',
            'PRIOR_SETTLEMENT',
            'REPAYMENT',
            'RECOVERY',
            'REVERSAL'
        )),

    CONSTRAINT chk_debt_events_transaction
        CHECK (
            event_type NOT IN (
                'REPAYMENT',
                'RECOVERY',
                'REVERSAL'
            )
            OR transaction_id IS NOT NULL
        ),

    CONSTRAINT chk_debt_events_prior_settlement
        CHECK (
            event_type <> 'PRIOR_SETTLEMENT'
            OR transaction_id IS NULL
        )
);


-- ============================================================
-- 20. AUDIT LOGS
-- ============================================================

CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    action VARCHAR(50) NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    entity_id UUID NOT NULL,
    previous_data JSONB,
    new_data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ============================================================
-- DATABASE INDEXES
-- ============================================================


-- Authentication

CREATE INDEX idx_user_sessions_user
    ON user_sessions(user_id);

CREATE INDEX idx_user_sessions_expiration
    ON user_sessions(expires_at);

CREATE INDEX idx_password_reset_tokens_user
    ON password_reset_tokens(user_id);

CREATE INDEX idx_email_verification_tokens_user
    ON email_verification_tokens(user_id);


-- Accounts

CREATE INDEX idx_account_purposes_user
    ON account_purposes(user_id);

CREATE INDEX idx_accounts_user_status
    ON accounts(user_id, status);

CREATE INDEX idx_accounts_purpose
    ON accounts(account_purpose_id);

CREATE INDEX idx_accounts_money_type
    ON accounts(money_type_id);


-- Categories and contacts

CREATE INDEX idx_categories_user_type
    ON categories(user_id, category_type);

CREATE INDEX idx_contacts_user
    ON contacts(user_id);


-- Debts

CREATE INDEX idx_debts_user_type
    ON debts(user_id, debt_type);

CREATE INDEX idx_debts_contact
    ON debts(contact_id);

CREATE INDEX idx_debts_due_date
    ON debts(user_id, due_date);


-- Financial plans

CREATE INDEX idx_financial_plans_user_date
    ON financial_plans(user_id, start_date);

CREATE INDEX idx_plan_items_plan
    ON financial_plan_items(financial_plan_id);

CREATE INDEX idx_plan_items_account
    ON financial_plan_items(destination_account_id);

CREATE INDEX idx_plan_items_debt
    ON financial_plan_items(debt_id);


-- Budgets

CREATE INDEX idx_budgets_user_account
    ON budgets(user_id, account_id);

CREATE INDEX idx_budgets_plan_item
    ON budgets(financial_plan_item_id);

CREATE INDEX idx_budget_items_category
    ON budget_items(category_id);


-- Transactions

CREATE INDEX idx_transactions_user_date
    ON transactions(user_id, transaction_date);

CREATE INDEX idx_transactions_user_type
    ON transactions(user_id, transaction_type);

CREATE INDEX idx_transactions_category
    ON transactions(category_id);

CREATE INDEX idx_transactions_contact
    ON transactions(contact_id);

CREATE INDEX idx_transaction_entries_account
    ON transaction_entries(account_id);

CREATE INDEX idx_transaction_allocations_plan
    ON transaction_allocations(financial_plan_item_id);

CREATE INDEX idx_transaction_allocations_budget
    ON transaction_allocations(budget_item_id);


-- Debt history

CREATE INDEX idx_debt_events_debt_date
    ON debt_events(debt_id, event_date);


-- Financial auditing

CREATE INDEX idx_audit_logs_user_date
    ON audit_logs(user_id, created_at);

CREATE INDEX idx_audit_logs_entity
    ON audit_logs(entity_type, entity_id);


-- ============================================================
-- END OF KILACOIN DATABASE SCHEMA
-- ============================================================

COMMIT;