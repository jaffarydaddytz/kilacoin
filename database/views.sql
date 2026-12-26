BEGIN;

-- ============================================================
-- KILACOIN DATABASE VIEWS
-- Plotbase Technologies Co. Ltd
-- PostgreSQL 18
-- ============================================================


-- ============================================================
-- 01. ACCOUNT BALANCES
-- ============================================================

CREATE OR REPLACE VIEW v_account_balances AS
SELECT
    a.id AS account_id,
    a.user_id,
    a.name AS account_name,
    a.money_type_id,
    mt.code AS money_type,
    a.account_purpose_id,
    ap.name AS account_purpose,
    ap.is_savings,
    a.currency,
    a.status,

    COALESCE(
        SUM(te.amount) FILTER (WHERE te.direction = 'IN'),
        0
    ) AS total_incoming,

    COALESCE(
        SUM(te.amount) FILTER (WHERE te.direction = 'OUT'),
        0
    ) AS total_outgoing,

    COALESCE(
        SUM(
            CASE
                WHEN te.direction = 'IN' THEN te.amount
                WHEN te.direction = 'OUT' THEN -te.amount
                ELSE 0
            END
        ),
        0
    ) AS balance

FROM accounts a

JOIN money_types mt
    ON mt.id = a.money_type_id

JOIN account_purposes ap
    ON ap.id = a.account_purpose_id

LEFT JOIN transaction_entries te
    ON te.account_id = a.id
    AND te.user_id = a.user_id

GROUP BY
    a.id,
    mt.code,
    ap.name,
    ap.is_savings;


-- ============================================================
-- 02. FINANCIAL PLAN ITEM PROGRESS
-- ============================================================

CREATE OR REPLACE VIEW v_financial_plan_item_progress AS
WITH execution AS (
    SELECT
        ta.user_id,
        ta.financial_plan_item_id,
        SUM(ta.allocated_amount) AS executed_amount

    FROM transaction_allocations ta

    JOIN transactions t
        ON t.id = ta.transaction_id
        AND t.user_id = ta.user_id

    WHERE ta.financial_plan_item_id IS NOT NULL
        AND t.status = 'POSTED'
        AND t.transaction_type <> 'REVERSAL'

    GROUP BY
        ta.user_id,
        ta.financial_plan_item_id
)

SELECT
    fpi.id AS plan_item_id,
    fpi.user_id,
    fpi.financial_plan_id,
    fpi.name,
    fpi.item_type,
    fpi.destination_account_id,
    fpi.debt_id,
    fp.currency,
    fpi.planned_amount,

    COALESCE(e.executed_amount, 0) AS executed_amount,

    fpi.planned_amount
        - COALESCE(e.executed_amount, 0)
        AS remaining_amount,

    ROUND(
        COALESCE(e.executed_amount, 0)
        / NULLIF(fpi.planned_amount, 0) * 100,
        2
    ) AS execution_percentage,

    CASE
        WHEN fpi.cancelled_at IS NOT NULL
            OR fp.cancelled_at IS NOT NULL
            THEN 'CANCELLED'

        WHEN COALESCE(e.executed_amount, 0) = 0
            THEN 'PENDING'

        WHEN e.executed_amount >= fpi.planned_amount
            THEN 'DONE'

        ELSE 'PARTIAL'
    END AS status,

    fpi.target_date,
    fpi.cancelled_at

FROM financial_plan_items fpi

JOIN financial_plans fp
    ON fp.id = fpi.financial_plan_id
    AND fp.user_id = fpi.user_id

LEFT JOIN execution e
    ON e.financial_plan_item_id = fpi.id
    AND e.user_id = fpi.user_id;


-- ============================================================
-- 03. FINANCIAL PLAN PROGRESS
-- ============================================================

CREATE OR REPLACE VIEW v_financial_plan_progress AS
WITH progress AS (
    SELECT
        fp.id AS financial_plan_id,
        fp.user_id,
        fp.name,
        fp.currency,
        fp.start_date,
        fp.end_date,
        fp.cancelled_at,

        COUNT(pi.plan_item_id) AS total_items,

        COUNT(pi.plan_item_id)
            FILTER (WHERE pi.status = 'DONE')
            AS completed_items,

        COUNT(pi.plan_item_id)
            FILTER (WHERE pi.status = 'PENDING')
            AS pending_items,

        COUNT(pi.plan_item_id)
            FILTER (WHERE pi.status = 'PARTIAL')
            AS partial_items,

        COUNT(pi.plan_item_id)
            FILTER (WHERE pi.status = 'CANCELLED')
            AS cancelled_items,

        COALESCE(
            SUM(pi.planned_amount)
                FILTER (WHERE pi.status <> 'CANCELLED'),
            0
        ) AS planned_amount,

        COALESCE(
            SUM(pi.executed_amount)
                FILTER (WHERE pi.status <> 'CANCELLED'),
            0
        ) AS executed_amount

    FROM financial_plans fp

    LEFT JOIN v_financial_plan_item_progress pi
        ON pi.financial_plan_id = fp.id
        AND pi.user_id = fp.user_id

    GROUP BY fp.id
)

SELECT
    p.*,

    planned_amount - executed_amount
        AS remaining_amount,

    COALESCE(
        ROUND(
            executed_amount
            / NULLIF(planned_amount, 0) * 100,
            2
        ),
        0
    ) AS execution_percentage,

    CASE
        WHEN cancelled_at IS NOT NULL
            THEN 'CANCELLED'

        WHEN total_items > 0
            AND cancelled_items = total_items
            THEN 'CANCELLED'

        WHEN total_items = 0
            THEN 'PENDING'

        WHEN completed_items + cancelled_items = total_items
            THEN 'DONE'

        WHEN executed_amount = 0
            THEN 'PENDING'

        ELSE 'PARTIAL'
    END AS status

FROM progress p;


-- ============================================================
-- 04. BUDGET ITEM PROGRESS
-- ============================================================

CREATE OR REPLACE VIEW v_budget_item_progress AS
WITH spending AS (
    SELECT
        ta.user_id,
        ta.budget_item_id,
        SUM(ta.allocated_amount) AS spent_amount

    FROM transaction_allocations ta

    JOIN transactions t
        ON t.id = ta.transaction_id
        AND t.user_id = ta.user_id

    WHERE ta.budget_item_id IS NOT NULL
        AND t.transaction_type = 'EXPENSE'
        AND t.status = 'POSTED'

    GROUP BY
        ta.user_id,
        ta.budget_item_id
)

SELECT
    bi.id AS budget_item_id,
    bi.user_id,
    bi.budget_id,
    b.account_id,
    bi.category_id,
    c.name AS category_name,
    a.currency,
    bi.allocated_amount,

    COALESCE(s.spent_amount, 0) AS spent_amount,

    bi.allocated_amount
        - COALESCE(s.spent_amount, 0)
        AS remaining_amount,

    ROUND(
        COALESCE(s.spent_amount, 0)
        / NULLIF(bi.allocated_amount, 0) * 100,
        2
    ) AS consumption_percentage,

    CASE
        WHEN COALESCE(s.spent_amount, 0) > bi.allocated_amount
            THEN 'OVERSPENT'

        WHEN COALESCE(s.spent_amount, 0) = bi.allocated_amount
            THEN 'EXHAUSTED'

        WHEN COALESCE(s.spent_amount, 0) = 0
            THEN 'UNUSED'

        ELSE 'IN_USE'
    END AS consumption_status

FROM budget_items bi

JOIN budgets b
    ON b.id = bi.budget_id
    AND b.user_id = bi.user_id

JOIN accounts a
    ON a.id = b.account_id
    AND a.user_id = b.user_id

JOIN categories c
    ON c.id = bi.category_id
    AND c.user_id = bi.user_id

LEFT JOIN spending s
    ON s.budget_item_id = bi.id
    AND s.user_id = bi.user_id;


-- ============================================================
-- 05. BUDGET PROGRESS
-- ============================================================

CREATE OR REPLACE VIEW v_budget_progress AS
WITH progress AS (
    SELECT
        b.id AS budget_id,
        b.user_id,
        b.account_id,
        b.financial_plan_item_id,
        b.name,
        a.currency,
        b.start_date,
        b.end_date,
        b.status,

        COUNT(bi.budget_item_id) AS total_categories,

        COUNT(bi.budget_item_id)
            FILTER (
                WHERE bi.consumption_status = 'OVERSPENT'
            ) AS overspent_categories,

        COALESCE(
            SUM(bi.allocated_amount),
            0
        ) AS allocated_amount,

        COALESCE(
            SUM(bi.spent_amount),
            0
        ) AS spent_amount

    FROM budgets b

    JOIN accounts a
        ON a.id = b.account_id
        AND a.user_id = b.user_id

    LEFT JOIN v_budget_item_progress bi
        ON bi.budget_id = b.id
        AND bi.user_id = b.user_id

    GROUP BY b.id, a.currency
)

SELECT
    p.*,

    allocated_amount - spent_amount
        AS remaining_amount,

    COALESCE(
        ROUND(
            spent_amount
            / NULLIF(allocated_amount, 0) * 100,
            2
        ),
        0
    ) AS consumption_percentage,

    CASE
        WHEN spent_amount > allocated_amount
            THEN 'OVERSPENT'

        WHEN allocated_amount > 0
            AND spent_amount = allocated_amount
            THEN 'EXHAUSTED'

        WHEN spent_amount = 0
            THEN 'UNUSED'

        ELSE 'IN_USE'
    END AS consumption_status

FROM progress p;


-- ============================================================
-- 06. SAVINGS BALANCES
-- ============================================================

CREATE OR REPLACE VIEW v_savings_balances AS
SELECT
    account_id,
    user_id,
    account_name,
    money_type_id,
    money_type,
    account_purpose_id,
    account_purpose,
    currency,
    status,
    balance

FROM v_account_balances

WHERE is_savings = TRUE;


-- ============================================================
-- 07. DEBT BALANCES
-- ============================================================

CREATE OR REPLACE VIEW v_debt_balances AS
WITH settlements AS (
    SELECT
        de.user_id,
        de.debt_id,
        SUM(de.amount) AS settled_amount

    FROM debt_events de

    LEFT JOIN transactions t
        ON t.id = de.transaction_id
        AND t.user_id = de.user_id

    WHERE
        (
            de.event_type = 'PRIOR_SETTLEMENT'
            AND de.transaction_id IS NULL
        )
        OR
        (
            de.event_type IN ('REPAYMENT', 'RECOVERY')
            AND t.status = 'POSTED'
        )

    GROUP BY
        de.user_id,
        de.debt_id
),

balances AS (
    SELECT
        d.id AS debt_id,
        d.user_id,
        d.contact_id,
        c.name AS contact_name,
        d.name,
        d.debt_type,
        d.registration_type,
        d.currency,
        d.original_amount,
        d.debt_date,
        d.due_date,

        COALESCE(s.settled_amount, 0) AS settled_amount,

        d.original_amount
            - COALESCE(s.settled_amount, 0)
            AS outstanding_amount

    FROM debts d

    JOIN contacts c
        ON c.id = d.contact_id
        AND c.user_id = d.user_id

    LEFT JOIN settlements s
        ON s.debt_id = d.id
        AND s.user_id = d.user_id
)

SELECT
    b.*,

    ROUND(
        settled_amount
        / NULLIF(original_amount, 0) * 100,
        2
    ) AS settlement_percentage,

    CASE
        WHEN outstanding_amount <= 0
            THEN 'PAID'

        WHEN settled_amount = 0
            THEN 'UNPAID'

        ELSE 'PARTIAL'
    END AS status,

    CASE
        WHEN due_date IS NOT NULL
            AND due_date < (
                CURRENT_TIMESTAMP AT TIME ZONE
                COALESCE(us.timezone, 'Africa/Dar_es_Salaam')
            )::DATE
            AND outstanding_amount > 0
            THEN TRUE

        ELSE FALSE
    END AS is_overdue

FROM balances b

LEFT JOIN user_settings us
    ON us.user_id = b.user_id;


-- ============================================================
-- 08. FINANCIAL POSITION
-- ============================================================

CREATE OR REPLACE VIEW v_financial_position AS
WITH account_totals AS (
    SELECT
        user_id,
        currency,

        SUM(balance) AS total_money,

        COALESCE(
            SUM(balance) FILTER (
                WHERE money_type = 'CASH'
            ),
            0
        ) AS total_cash,

        COALESCE(
            SUM(balance) FILTER (
                WHERE money_type = 'BANK'
            ),
            0
        ) AS total_bank,

        COALESCE(
            SUM(balance) FILTER (
                WHERE money_type = 'MOBILE_MONEY'
            ),
            0
        ) AS total_mobile_money,

        COALESCE(
            SUM(balance) FILTER (
                WHERE is_savings = TRUE
            ),
            0
        ) AS total_savings

    FROM v_account_balances

    GROUP BY user_id, currency
),

debt_totals AS (
    SELECT
        user_id,
        currency,

        COALESCE(
            SUM(outstanding_amount) FILTER (
                WHERE debt_type = 'PAYABLE'
            ),
            0
        ) AS total_payables,

        COALESCE(
            SUM(outstanding_amount) FILTER (
                WHERE debt_type = 'RECEIVABLE'
            ),
            0
        ) AS total_receivables

    FROM v_debt_balances

    GROUP BY user_id, currency
),

user_currencies AS (
    SELECT
        u.id AS user_id,
        COALESCE(us.currency, 'TZS') AS currency

    FROM users u

    LEFT JOIN user_settings us
        ON us.user_id = u.id

    UNION

    SELECT user_id, currency
    FROM account_totals

    UNION

    SELECT user_id, currency
    FROM debt_totals
)

SELECT
    uc.user_id,
    uc.currency,

    COALESCE(a.total_money, 0) AS total_money,
    COALESCE(a.total_cash, 0) AS total_cash,
    COALESCE(a.total_bank, 0) AS total_bank,
    COALESCE(a.total_mobile_money, 0) AS total_mobile_money,
    COALESCE(a.total_savings, 0) AS total_savings,
    COALESCE(d.total_payables, 0) AS total_payables,
    COALESCE(d.total_receivables, 0) AS total_receivables,

    COALESCE(d.total_payables, 0)
        - COALESCE(d.total_receivables, 0)
        AS net_debt_obligation,

    COALESCE(a.total_money, 0)
        + COALESCE(d.total_receivables, 0)
        - COALESCE(d.total_payables, 0)
        AS net_financial_position

FROM user_currencies uc

LEFT JOIN account_totals a
    ON a.user_id = uc.user_id
    AND a.currency = uc.currency

LEFT JOIN debt_totals d
    ON d.user_id = uc.user_id
    AND d.currency = uc.currency;


-- ============================================================
-- END OF KILACOIN DATABASE VIEWS
-- ============================================================

COMMIT;