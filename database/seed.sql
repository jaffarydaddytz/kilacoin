BEGIN;

-- ============================================================
-- KILACOIN DATABASE SEED DATA
-- Plotbase Technologies Co. Ltd
-- ============================================================


-- ============================================================
-- 01. MONEY TYPES
-- ============================================================

INSERT INTO money_types (
    id,
    code,
    name,
    description
)
VALUES
    (1, 'CASH', 'Cash', 'Physical money held by the user'),
    (2, 'BANK', 'Bank', 'Money held in bank accounts'),
    (3, 'MOBILE_MONEY', 'Mobile Money', 'Money held in mobile money wallets')
ON CONFLICT (id) DO NOTHING;


-- ============================================================
-- 02. DEFAULT ACCOUNT PURPOSES
-- ============================================================

INSERT INTO account_purposes (
    user_id,
    code,
    name,
    description,
    is_savings
)
VALUES
    (
        NULL,
        'INCOME',
        'Income',
        'Accounts used to receive income',
        FALSE
    ),
    (
        NULL,
        'SAVINGS',
        'Savings',
        'Accounts used to accumulate savings',
        TRUE
    ),
    (
        NULL,
        'HOUSING',
        'Housing',
        'Accounts used for rent, electricity, water and housing expenses',
        FALSE
    ),
    (
        NULL,
        'LIVING_EXPENSES',
        'Living Expenses',
        'Accounts used for everyday living expenses',
        FALSE
    ),
    (
        NULL,
        'EMERGENCY',
        'Emergency',
        'Accounts used to hold money for emergencies',
        FALSE
    ),
    (
        NULL,
        'DEBT_REPAYMENT',
        'Debt Repayment',
        'Accounts used to prepare for debt repayments',
        FALSE
    ),
    (
        NULL,
        'BUSINESS',
        'Business',
        'Accounts used for personal business-related finances',
        FALSE
    ),
    (
        NULL,
        'GENERAL',
        'General',
        'Accounts used for general financial purposes',
        FALSE
    )
ON CONFLICT (user_id, code) DO NOTHING;


-- ============================================================
-- END OF SEED DATA
-- ============================================================

COMMIT;