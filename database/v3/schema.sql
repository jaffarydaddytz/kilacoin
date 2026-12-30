BEGIN;

-- KILACOIN DATABASE SCHEMA V3
-- Consolidates V1 financial planning/debt capabilities and V2 payday,
-- money-binder and envelope capabilities. PostgreSQL 18.
-- All monetary values are NUMERIC; API responses should serialize them as strings.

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
    CONSTRAINT chk_users_status CHECK (status IN ('ACTIVE','INACTIVE','SUSPENDED')),
    UNIQUE (id)
);
CREATE UNIQUE INDEX uq_users_email ON users (LOWER(email));

CREATE TABLE user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_id UUID NOT NULL UNIQUE,
    device_information TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    CONSTRAINT chk_sessions_expiration CHECK (expires_at > created_at)
);
CREATE INDEX idx_user_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_user_sessions_expiration ON user_sessions(expires_at);

CREATE TABLE password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_password_reset_expiration CHECK (expires_at > created_at)
);
CREATE INDEX idx_password_reset_user ON password_reset_tokens(user_id);

CREATE TABLE email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_email_verification_expiration CHECK (expires_at > created_at)
);
CREATE INDEX idx_email_verification_user ON email_verification_tokens(user_id);

CREATE TABLE user_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id),
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    timezone VARCHAR(100) NOT NULL DEFAULT 'Africa/Dar_es_Salaam',
    language VARCHAR(10) NOT NULL DEFAULT 'en',
    date_format VARCHAR(30) NOT NULL DEFAULT 'DD/MM/YYYY',
    time_format VARCHAR(10) NOT NULL DEFAULT '24h',
    financial_cycle_start_day SMALLINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_settings_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_settings_language CHECK (language IN ('en','sw')),
    CONSTRAINT chk_settings_time_format CHECK (time_format IN ('12h','24h')),
    CONSTRAINT chk_settings_cycle_day CHECK (financial_cycle_start_day BETWEEN 1 AND 31)
);

CREATE TABLE money_types (
    id SMALLINT PRIMARY KEY,
    code VARCHAR(30) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    CONSTRAINT chk_money_types_code CHECK (code IN ('CASH','BANK','MOBILE_MONEY'))
);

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
    UNIQUE NULLS NOT DISTINCT (user_id, code),
    UNIQUE (user_id, id)
);

CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    money_type_id SMALLINT NOT NULL REFERENCES money_types(id),
    account_purpose_id UUID REFERENCES account_purposes(id),
    name VARCHAR(150) NOT NULL,
    provider_name VARCHAR(150),
    account_number VARCHAR(100),
    mobile_number VARCHAR(30),
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    opening_balance NUMERIC(19,4) NOT NULL DEFAULT 0,
    opening_balance_date DATE NOT NULL DEFAULT CURRENT_DATE,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archived_at TIMESTAMPTZ,
    UNIQUE (user_id, id),
    UNIQUE (user_id, id, money_type_id),
    CONSTRAINT chk_accounts_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_accounts_status CHECK (status IN ('ACTIVE','ARCHIVED')),
    CONSTRAINT chk_accounts_opening_balance CHECK (opening_balance <> 'NaN'::NUMERIC)
);
CREATE INDEX idx_accounts_user_status ON accounts(user_id,status);
CREATE INDEX idx_accounts_money_type ON accounts(money_type_id);
CREATE INDEX idx_accounts_purpose ON accounts(account_purpose_id);

CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(100) NOT NULL,
    category_type VARCHAR(20) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    CONSTRAINT chk_categories_type CHECK (category_type IN ('INCOME','EXPENSE')),
    CONSTRAINT chk_categories_status CHECK (status IN ('ACTIVE','ARCHIVED'))
);
CREATE UNIQUE INDEX uq_categories_user_name ON categories(user_id,category_type,LOWER(name));
CREATE INDEX idx_categories_user_type ON categories(user_id,category_type);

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
    UNIQUE (user_id,id),
    CONSTRAINT chk_contacts_type CHECK (contact_type IN ('INDIVIDUAL','ORGANIZATION')),
    CONSTRAINT chk_contacts_status CHECK (status IN ('ACTIVE','ARCHIVED'))
);
CREATE INDEX idx_contacts_user ON contacts(user_id,status);

CREATE TABLE income_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(150) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    CONSTRAINT chk_income_sources_status CHECK (status IN ('ACTIVE','ARCHIVED'))
);
CREATE UNIQUE INDEX uq_income_sources_user_name ON income_sources(user_id,LOWER(name));

CREATE TABLE expected_incomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    income_source_id UUID NOT NULL,
    expected_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    expected_date DATE NOT NULL,
    confidence VARCHAR(20) NOT NULL DEFAULT 'EXPECTED',
    status VARCHAR(24) NOT NULL DEFAULT 'EXPECTED',
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,income_source_id) REFERENCES income_sources(user_id,id),
    CONSTRAINT chk_expected_income_amount CHECK (expected_amount > 0 AND expected_amount <> 'NaN'::NUMERIC),
    CONSTRAINT chk_expected_income_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_expected_income_confidence CHECK (confidence IN ('CONFIRMED','LIKELY','UNCERTAIN','EXPECTED')),
    CONSTRAINT chk_expected_income_status CHECK (status IN ('EXPECTED','PARTIALLY_RECEIVED','RECEIVED','CANCELLED'))
);
CREATE INDEX idx_expected_incomes_user_date ON expected_incomes(user_id,expected_date DESC);

-- Transactions are the only source of actual account movements.
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    transaction_type VARCHAR(30) NOT NULL,
    category_id UUID,
    contact_id UUID,
    amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    description TEXT,
    reference_number VARCHAR(150),
    idempotency_key VARCHAR(150),
    transaction_date DATE NOT NULL,
    transaction_time TIME,
    transaction_timezone VARCHAR(100) NOT NULL DEFAULT 'Africa/Dar_es_Salaam',
    occurred_at TIMESTAMPTZ,
    status VARCHAR(20) NOT NULL DEFAULT 'POSTED',
    reversal_of_id UUID,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    UNIQUE (user_id,reversal_of_id),
    FOREIGN KEY (user_id,category_id) REFERENCES categories(user_id,id),
    FOREIGN KEY (user_id,contact_id) REFERENCES contacts(user_id,id),
    FOREIGN KEY (user_id,reversal_of_id) REFERENCES transactions(user_id,id),
    CONSTRAINT chk_transactions_amount CHECK (amount > 0 AND amount <> 'NaN'::NUMERIC),
    CONSTRAINT chk_transactions_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_transactions_type CHECK (transaction_type IN ('INCOME','EXPENSE','TRANSFER','BORROWING','LENDING','DEBT_REPAYMENT','DEBT_RECOVERY','ADJUSTMENT','REVERSAL')),
    CONSTRAINT chk_transactions_status CHECK (status IN ('POSTED','REVERSED')),
    CONSTRAINT chk_transactions_reversal CHECK ((transaction_type='REVERSAL' AND reversal_of_id IS NOT NULL AND reversal_of_id<>id) OR (transaction_type<>'REVERSAL' AND reversal_of_id IS NULL)),
    CONSTRAINT chk_transactions_category CHECK (transaction_type NOT IN ('INCOME','EXPENSE') OR category_id IS NOT NULL)
);
CREATE INDEX idx_transactions_user_date ON transactions(user_id,transaction_date DESC,recorded_at DESC);
CREATE INDEX idx_transactions_user_type ON transactions(user_id,transaction_type);
CREATE INDEX idx_transactions_category ON transactions(category_id);
CREATE INDEX idx_transactions_contact ON transactions(contact_id);
CREATE UNIQUE INDEX uq_transactions_idempotency ON transactions(user_id,idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE transaction_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    transaction_id UUID NOT NULL,
    account_id UUID NOT NULL,
    envelope_id UUID,
    signed_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,transaction_id) REFERENCES transactions(user_id,id),
    FOREIGN KEY (user_id,account_id) REFERENCES accounts(user_id,id),
    CONSTRAINT chk_transaction_entry_amount CHECK (signed_amount <> 0 AND signed_amount <> 'NaN'::NUMERIC),
    CONSTRAINT chk_transaction_entry_currency CHECK (currency ~ '^[A-Z]{3}$'),
    UNIQUE (transaction_id,account_id)
);
CREATE INDEX idx_transaction_entries_user_account ON transaction_entries(user_id,account_id,created_at);
CREATE INDEX idx_transaction_entries_transaction ON transaction_entries(user_id,transaction_id);

CREATE TABLE income_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    expected_income_id UUID,
    transaction_id UUID NOT NULL UNIQUE,
    receiving_account_id UUID NOT NULL,
    received_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    received_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,expected_income_id) REFERENCES expected_incomes(user_id,id),
    FOREIGN KEY (user_id,transaction_id) REFERENCES transactions(user_id,id),
    FOREIGN KEY (user_id,receiving_account_id) REFERENCES accounts(user_id,id),
    CONSTRAINT chk_income_receipt_amount CHECK (received_amount > 0 AND received_amount <> 'NaN'::NUMERIC),
    CONSTRAINT chk_income_receipt_currency CHECK (currency ~ '^[A-Z]{3}$')
);
CREATE INDEX idx_income_receipts_user_date ON income_receipts(user_id,received_at DESC);

CREATE TABLE income_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(150) NOT NULL,
    cycle_start DATE NOT NULL,
    cycle_end DATE,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    expected_income_id UUID,
    current_version INTEGER NOT NULL DEFAULT 1,
    status VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,expected_income_id) REFERENCES expected_incomes(user_id,id),
    CONSTRAINT chk_income_plan_dates CHECK (cycle_end IS NULL OR cycle_end >= cycle_start),
    CONSTRAINT chk_income_plan_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_income_plan_status CHECK (status IN ('DRAFT','REFLECTING','FINALIZED','AWAITING_INCOME','EXECUTING','REVIEWED','CANCELLED'))
);
CREATE INDEX idx_income_plans_user_cycle ON income_plans(user_id,cycle_start DESC);

CREATE TABLE income_plan_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    income_plan_id UUID NOT NULL,
    version_number INTEGER NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    reflection_started_at TIMESTAMPTZ,
    reflection_ends_at TIMESTAMPTZ,
    finalized_at TIMESTAMPTZ,
    revision_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    UNIQUE (income_plan_id,version_number),
    FOREIGN KEY (user_id,income_plan_id) REFERENCES income_plans(user_id,id),
    CONSTRAINT chk_income_plan_version_number CHECK (version_number > 0),
    CONSTRAINT chk_income_plan_version_status CHECK (status IN ('DRAFT','REFLECTING','FINALIZED','CANCELLED','REVIEWED')),
    CONSTRAINT chk_income_plan_reflection CHECK (reflection_ends_at IS NULL OR (reflection_started_at IS NOT NULL AND reflection_ends_at > reflection_started_at))
);

CREATE TABLE money_binders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    account_id UUID NOT NULL UNIQUE,
    money_type_id SMALLINT NOT NULL DEFAULT 1,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,account_id,money_type_id) REFERENCES accounts(user_id,id,money_type_id),
    CONSTRAINT chk_money_binder_cash CHECK (money_type_id=1),
    CONSTRAINT chk_money_binder_status CHECK (status IN ('ACTIVE','ARCHIVED'))
);
CREATE INDEX idx_money_binders_user ON money_binders(user_id,status);

CREATE TABLE envelopes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    money_binder_id UUID NOT NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    allocation_period VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
    target_amount NUMERIC(19,4),
    carry_forward BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,money_binder_id) REFERENCES money_binders(user_id,id),
    CONSTRAINT chk_envelope_period CHECK (allocation_period IN ('DAILY','WEEKLY','MONTHLY','ONE_TIME')),
    CONSTRAINT chk_envelope_target CHECK (target_amount IS NULL OR (target_amount>0 AND target_amount<>'NaN'::NUMERIC)),
    CONSTRAINT chk_envelope_status CHECK (status IN ('ACTIVE','ARCHIVED'))
);
CREATE UNIQUE INDEX uq_envelopes_binder_name ON envelopes(money_binder_id,LOWER(name));
CREATE INDEX idx_envelopes_user_binder ON envelopes(user_id,money_binder_id);

ALTER TABLE transaction_entries
    ADD CONSTRAINT fk_transaction_entry_envelope
    FOREIGN KEY (user_id,envelope_id) REFERENCES envelopes(user_id,id);

CREATE TABLE debts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    contact_id UUID NOT NULL,
    name VARCHAR(150) NOT NULL,
    debt_type VARCHAR(20) NOT NULL,
    original_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    registration_type VARCHAR(20) NOT NULL DEFAULT 'NEW',
    description TEXT,
    debt_date DATE NOT NULL,
    due_date DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,contact_id) REFERENCES contacts(user_id,id),
    CONSTRAINT chk_debts_type CHECK (debt_type IN ('PAYABLE','RECEIVABLE')),
    CONSTRAINT chk_debts_registration CHECK (registration_type IN ('NEW','EXISTING')),
    CONSTRAINT chk_debts_amount CHECK (original_amount>0 AND original_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_debts_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_debts_due_date CHECK (due_date IS NULL OR due_date>=debt_date),
    CONSTRAINT chk_debts_status CHECK (status IN ('ACTIVE','SETTLED','CANCELLED'))
);
CREATE INDEX idx_debts_user_type ON debts(user_id,debt_type,status);
CREATE INDEX idx_debts_contact ON debts(user_id,contact_id);
CREATE INDEX idx_debts_due_date ON debts(user_id,due_date);

CREATE TABLE allocation_destinations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(150) NOT NULL,
    destination_type VARCHAR(20) NOT NULL,
    linked_account_id UUID,
    linked_envelope_id UUID,
    linked_debt_id UUID,
    linked_contact_id UUID,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,linked_account_id) REFERENCES accounts(user_id,id),
    FOREIGN KEY (user_id,linked_envelope_id) REFERENCES envelopes(user_id,id),
    FOREIGN KEY (user_id,linked_debt_id) REFERENCES debts(user_id,id),
    FOREIGN KEY (user_id,linked_contact_id) REFERENCES contacts(user_id,id),
    CONSTRAINT chk_destination_type CHECK (destination_type IN ('ACCOUNT','ENVELOPE','DEBT','PERSON','EXPENSE','OTHER')),
    CONSTRAINT chk_destination_status CHECK (status IN ('ACTIVE','ARCHIVED')),
    CONSTRAINT chk_destination_link CHECK (
        (destination_type='ACCOUNT' AND linked_account_id IS NOT NULL AND linked_envelope_id IS NULL AND linked_debt_id IS NULL AND linked_contact_id IS NULL) OR
        (destination_type='ENVELOPE' AND linked_account_id IS NULL AND linked_envelope_id IS NOT NULL AND linked_debt_id IS NULL AND linked_contact_id IS NULL) OR
        (destination_type='DEBT' AND linked_account_id IS NULL AND linked_envelope_id IS NULL AND linked_debt_id IS NOT NULL AND linked_contact_id IS NULL) OR
        (destination_type='PERSON' AND linked_account_id IS NULL AND linked_envelope_id IS NULL AND linked_debt_id IS NULL AND linked_contact_id IS NOT NULL) OR
        (destination_type IN ('EXPENSE','OTHER') AND linked_account_id IS NULL AND linked_envelope_id IS NULL AND linked_debt_id IS NULL AND linked_contact_id IS NULL)
    )
);
CREATE INDEX idx_destinations_user ON allocation_destinations(user_id,status);

CREATE TABLE income_plan_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    plan_version_id UUID NOT NULL,
    destination_id UUID NOT NULL,
    planned_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    priority SMALLINT NOT NULL DEFAULT 100,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,plan_version_id) REFERENCES income_plan_versions(user_id,id),
    FOREIGN KEY (user_id,destination_id) REFERENCES allocation_destinations(user_id,id),
    CONSTRAINT chk_plan_allocation_amount CHECK (planned_amount>0 AND planned_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_plan_allocation_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_plan_allocation_priority CHECK (priority>=0)
);
CREATE INDEX idx_plan_allocations_version ON income_plan_allocations(user_id,plan_version_id);

CREATE TABLE budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    income_plan_id UUID,
    account_id UUID,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    start_date DATE NOT NULL,
    end_date DATE,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,income_plan_id) REFERENCES income_plans(user_id,id),
    FOREIGN KEY (user_id,account_id) REFERENCES accounts(user_id,id),
    CONSTRAINT chk_budgets_dates CHECK (end_date IS NULL OR end_date>=start_date),
    CONSTRAINT chk_budgets_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_budgets_status CHECK (status IN ('DRAFT','ACTIVE','CLOSED','CANCELLED'))
);
CREATE INDEX idx_budgets_user_period ON budgets(user_id,start_date,end_date);

CREATE TABLE budget_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    budget_id UUID NOT NULL,
    category_id UUID NOT NULL,
    name VARCHAR(150),
    quantity NUMERIC(19,4),
    unit_price NUMERIC(19,4),
    allocated_amount NUMERIC(19,4) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    UNIQUE (budget_id,category_id),
    FOREIGN KEY (user_id,budget_id) REFERENCES budgets(user_id,id),
    FOREIGN KEY (user_id,category_id) REFERENCES categories(user_id,id),
    CONSTRAINT chk_budget_item_amount CHECK (allocated_amount>0 AND allocated_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_budget_item_quantity CHECK (quantity IS NULL OR quantity>0),
    CONSTRAINT chk_budget_item_unit_price CHECK (unit_price IS NULL OR unit_price>=0)
);
CREATE INDEX idx_budget_items_category ON budget_items(user_id,category_id);

CREATE TABLE payday_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    income_receipt_id UUID NOT NULL,
    destination_id UUID NOT NULL,
    amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,income_receipt_id) REFERENCES income_receipts(user_id,id),
    FOREIGN KEY (user_id,destination_id) REFERENCES allocation_destinations(user_id,id),
    UNIQUE (income_receipt_id,destination_id),
    CONSTRAINT chk_payday_allocation_amount CHECK (amount>0 AND amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_payday_allocation_currency CHECK (currency ~ '^[A-Z]{3}$')
);
CREATE INDEX idx_payday_allocations_receipt ON payday_allocations(user_id,income_receipt_id);

CREATE TABLE envelope_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    envelope_id UUID NOT NULL,
    allocation_type VARCHAR(20) NOT NULL,
    amount NUMERIC(19,4) NOT NULL,
    transaction_id UUID,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,envelope_id) REFERENCES envelopes(user_id,id),
    FOREIGN KEY (user_id,transaction_id) REFERENCES transactions(user_id,id),
    CONSTRAINT chk_envelope_allocation_type CHECK (allocation_type IN ('ALLOCATE','RELEASE','SPEND','ADJUST')),
    CONSTRAINT chk_envelope_allocation_amount CHECK (amount>0 AND amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_envelope_spend_transaction CHECK (allocation_type<>'SPEND' OR transaction_id IS NOT NULL)
);
CREATE INDEX idx_envelope_allocations_envelope ON envelope_allocations(user_id,envelope_id,created_at);

CREATE TABLE transaction_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    transaction_id UUID NOT NULL,
    plan_allocation_id UUID,
    budget_item_id UUID,
    allocated_amount NUMERIC(19,4) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,transaction_id) REFERENCES transactions(user_id,id),
    FOREIGN KEY (user_id,plan_allocation_id) REFERENCES income_plan_allocations(user_id,id),
    FOREIGN KEY (user_id,budget_item_id) REFERENCES budget_items(user_id,id),
    CONSTRAINT chk_transaction_allocation_amount CHECK (allocated_amount>0 AND allocated_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_transaction_allocation_target CHECK ((plan_allocation_id IS NOT NULL AND budget_item_id IS NULL) OR (plan_allocation_id IS NULL AND budget_item_id IS NOT NULL))
);
CREATE UNIQUE INDEX uq_transaction_plan_allocation ON transaction_allocations(transaction_id,plan_allocation_id) WHERE plan_allocation_id IS NOT NULL;
CREATE UNIQUE INDEX uq_transaction_budget_item ON transaction_allocations(transaction_id,budget_item_id) WHERE budget_item_id IS NOT NULL;

CREATE TABLE goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    name VARCHAR(150) NOT NULL,
    description TEXT,
    target_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    target_date DATE,
    priority SMALLINT NOT NULL DEFAULT 100,
    linked_account_id UUID,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,linked_account_id) REFERENCES accounts(user_id,id),
    CONSTRAINT chk_goals_target CHECK (target_amount>0 AND target_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_goals_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_goals_priority CHECK (priority>=0),
    CONSTRAINT chk_goals_status CHECK (status IN ('ACTIVE','PAUSED','COMPLETED','CANCELLED'))
);
CREATE INDEX idx_goals_user_status ON goals(user_id,status,target_date);

CREATE TABLE goal_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    goal_id UUID NOT NULL,
    scheduled_amount NUMERIC(19,4) NOT NULL,
    frequency VARCHAR(20) NOT NULL,
    next_due_date DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,goal_id) REFERENCES goals(user_id,id),
    CONSTRAINT chk_goal_schedule_amount CHECK (scheduled_amount>0 AND scheduled_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_goal_schedule_frequency CHECK (frequency IN ('WEEKLY','FORTNIGHTLY','MONTHLY','CUSTOM')),
    CONSTRAINT chk_goal_schedule_status CHECK (status IN ('ACTIVE','PAUSED','COMPLETED'))
);

CREATE TABLE goal_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    goal_id UUID NOT NULL,
    transaction_id UUID NOT NULL,
    event_type VARCHAR(20) NOT NULL,
    amount NUMERIC(19,4) NOT NULL,
    event_date DATE NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,goal_id) REFERENCES goals(user_id,id),
    FOREIGN KEY (user_id,transaction_id) REFERENCES transactions(user_id,id),
    UNIQUE (transaction_id,goal_id),
    CONSTRAINT chk_goal_event_type CHECK (event_type IN ('CONTRIBUTION','WITHDRAWAL')),
    CONSTRAINT chk_goal_event_amount CHECK (amount>0 AND amount<>'NaN'::NUMERIC)
);
CREATE INDEX idx_goal_events_goal_date ON goal_events(user_id,goal_id,event_date);

CREATE TABLE financial_decisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    title VARCHAR(150) NOT NULL,
    proposed_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'TZS',
    reason TEXT NOT NULL,
    alternatives TEXT,
    goal_impact TEXT,
    reflection_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reflection_ends_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'REFLECTING',
    decision_reason TEXT,
    decided_at TIMESTAMPTZ,
    execution_transaction_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id,id),
    FOREIGN KEY (user_id,execution_transaction_id) REFERENCES transactions(user_id,id),
    CONSTRAINT chk_decision_amount CHECK (proposed_amount>0 AND proposed_amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_decision_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_decision_reflection CHECK (reflection_ends_at>reflection_started_at),
    CONSTRAINT chk_decision_status CHECK (status IN ('REFLECTING','APPROVED','REJECTED','DEFERRED','EXECUTED','CANCELLED'))
);
CREATE INDEX idx_decisions_user_status ON financial_decisions(user_id,status,reflection_ends_at);

CREATE TABLE debt_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    debt_id UUID NOT NULL,
    transaction_id UUID,
    event_type VARCHAR(30) NOT NULL,
    amount NUMERIC(19,4) NOT NULL,
    event_date DATE NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,debt_id) REFERENCES debts(user_id,id),
    FOREIGN KEY (user_id,transaction_id) REFERENCES transactions(user_id,id),
    UNIQUE (transaction_id),
    CONSTRAINT chk_debt_events_amount CHECK (amount>0 AND amount<>'NaN'::NUMERIC),
    CONSTRAINT chk_debt_events_type CHECK (event_type IN ('ORIGINATION','PRIOR_SETTLEMENT','REPAYMENT','RECOVERY','ADJUSTMENT','REVERSAL')),
    CONSTRAINT chk_debt_events_transaction CHECK (event_type NOT IN ('REPAYMENT','RECOVERY','REVERSAL') OR transaction_id IS NOT NULL),
    CONSTRAINT chk_debt_events_prior_settlement CHECK (event_type<>'PRIOR_SETTLEMENT' OR transaction_id IS NULL)
);
CREATE INDEX idx_debt_events_debt_date ON debt_events(user_id,debt_id,event_date);

CREATE TABLE reconciliations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    account_id UUID NOT NULL,
    reconciled_at TIMESTAMPTZ NOT NULL,
    recorded_balance NUMERIC(19,4) NOT NULL,
    observed_balance NUMERIC(19,4) NOT NULL,
    difference_amount NUMERIC(19,4) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    reason TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'REVIEW',
    adjustment_transaction_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id,account_id) REFERENCES accounts(user_id,id),
    FOREIGN KEY (user_id,adjustment_transaction_id) REFERENCES transactions(user_id,id),
    CONSTRAINT chk_reconciliation_currency CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT chk_reconciliation_status CHECK (status IN ('REVIEW','CONFIRMED','CANCELLED')),
    CONSTRAINT chk_reconciliation_difference CHECK (difference_amount=observed_balance-recorded_balance)
);
CREATE INDEX idx_reconciliations_account_date ON reconciliations(user_id,account_id,reconciled_at DESC);

CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    notification_type VARCHAR(50) NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::JSONB,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_notifications_user_unread ON notifications(user_id,created_at DESC) WHERE read_at IS NULL;

CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id),
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    entity_id UUID,
    previous_data JSONB,
    new_data JSONB,
    request_id VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_user_date ON audit_logs(user_id,created_at DESC);
CREATE INDEX idx_audit_logs_entity ON audit_logs(entity_type,entity_id);

-- The database stores reservations/allocations separately from account movements.
-- They never contribute to account balances; only transaction_entries do.

COMMIT;
