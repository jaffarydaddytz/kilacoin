-- Read-only reporting views. Reservations and goal progress do not add to account assets.

CREATE OR REPLACE VIEW v_account_balances WITH (security_invoker=true) AS
SELECT
    a.user_id,
    a.id AS account_id,
    a.name AS account_name,
    a.currency,
    a.opening_balance
      + COALESCE(SUM(te.signed_amount) FILTER (WHERE t.status='POSTED'),0) AS current_balance
FROM accounts a
LEFT JOIN transaction_entries te
    ON te.user_id=a.user_id AND te.account_id=a.id
LEFT JOIN transactions t
    ON t.user_id=te.user_id AND t.id=te.transaction_id
GROUP BY a.user_id,a.id,a.name,a.currency,a.opening_balance;

CREATE OR REPLACE VIEW v_expected_income_progress WITH (security_invoker=true) AS
SELECT
    ei.user_id,
    ei.id AS expected_income_id,
    ei.expected_amount,
    ei.currency,
    COALESCE(SUM(ir.received_amount) FILTER (WHERE t.status='POSTED'),0) AS received_amount,
    ei.expected_amount-COALESCE(SUM(ir.received_amount) FILTER (WHERE t.status='POSTED'),0) AS remaining_expected_amount,
    ei.status
FROM expected_incomes ei
LEFT JOIN income_receipts ir
    ON ir.user_id=ei.user_id AND ir.expected_income_id=ei.id
LEFT JOIN transactions t
    ON t.user_id=ir.user_id AND t.id=ir.transaction_id
GROUP BY ei.user_id,ei.id,ei.expected_amount,ei.currency,ei.status;

CREATE OR REPLACE VIEW v_goal_progress WITH (security_invoker=true) AS
SELECT
    g.user_id,
    g.id AS goal_id,
    g.name,
    g.target_amount,
    g.currency,
    COALESCE(SUM(CASE WHEN ge.event_type='CONTRIBUTION' THEN ge.amount
                      WHEN ge.event_type='WITHDRAWAL' THEN -ge.amount
                      ELSE 0 END),0) AS net_contributions,
    GREATEST(g.target_amount-COALESCE(SUM(CASE WHEN ge.event_type='CONTRIBUTION' THEN ge.amount
                                               WHEN ge.event_type='WITHDRAWAL' THEN -ge.amount
                                               ELSE 0 END),0),0) AS remaining_amount,
    CASE WHEN g.target_amount=0 THEN 0
         ELSE ROUND((COALESCE(SUM(CASE WHEN ge.event_type='CONTRIBUTION' THEN ge.amount
                                      WHEN ge.event_type='WITHDRAWAL' THEN -ge.amount
                                      ELSE 0 END),0)/g.target_amount)*100,2)
    END AS progress_percent
FROM goals g
LEFT JOIN goal_events ge ON ge.user_id=g.user_id AND ge.goal_id=g.id
LEFT JOIN transactions t ON t.user_id=ge.user_id AND t.id=ge.transaction_id AND t.status='POSTED'
WHERE ge.id IS NULL OR t.id IS NOT NULL
GROUP BY g.user_id,g.id,g.name,g.target_amount,g.currency;

CREATE OR REPLACE VIEW v_debt_balances WITH (security_invoker=true) AS
SELECT
    d.user_id,
    d.id AS debt_id,
    d.name,
    d.debt_type,
    d.original_amount,
    d.currency,
    d.original_amount
      - COALESCE(SUM(CASE
          WHEN de.event_type IN ('REPAYMENT','RECOVERY','PRIOR_SETTLEMENT') THEN de.amount
          ELSE 0 END),0) AS outstanding_amount,
    d.status
FROM debts d
LEFT JOIN debt_events de ON de.user_id=d.user_id AND de.debt_id=d.id
LEFT JOIN transactions t ON t.user_id=de.user_id AND t.id=de.transaction_id
WHERE de.id IS NULL OR de.transaction_id IS NULL OR t.status='POSTED'
GROUP BY d.user_id,d.id,d.name,d.debt_type,d.original_amount,d.currency,d.status;

CREATE OR REPLACE VIEW v_budget_performance WITH (security_invoker=true) AS
SELECT
    b.user_id,
    b.id AS budget_id,
    bi.id AS budget_item_id,
    bi.category_id,
    bi.name AS item_name,
    bi.allocated_amount,
    COALESCE(SUM(ta.allocated_amount) FILTER (WHERE t.status='POSTED' AND t.transaction_type='EXPENSE'),0) AS linked_actual_amount,
    bi.allocated_amount-COALESCE(SUM(ta.allocated_amount) FILTER (WHERE t.status='POSTED' AND t.transaction_type='EXPENSE'),0) AS remaining_amount
FROM budgets b
JOIN budget_items bi ON bi.user_id=b.user_id AND bi.budget_id=b.id
LEFT JOIN transaction_allocations ta ON ta.user_id=bi.user_id AND ta.budget_item_id=bi.id
LEFT JOIN transactions t ON t.user_id=ta.user_id AND t.id=ta.transaction_id
GROUP BY b.user_id,b.id,bi.id,bi.category_id,bi.name,bi.allocated_amount;

CREATE OR REPLACE VIEW v_envelope_balances WITH (security_invoker=true) AS
SELECT
    e.user_id,
    e.id AS envelope_id,
    e.money_binder_id,
    e.name,
    COALESCE(SUM(CASE
        WHEN ea.allocation_type IN ('ALLOCATE','ADJUST') THEN ea.amount
        WHEN ea.allocation_type IN ('RELEASE','SPEND') THEN -ea.amount
        ELSE 0 END),0) AS reserved_balance
FROM envelopes e
LEFT JOIN envelope_allocations ea ON ea.user_id=e.user_id AND ea.envelope_id=e.id
LEFT JOIN transactions t ON t.user_id=ea.user_id AND t.id=ea.transaction_id
WHERE ea.id IS NULL OR ea.transaction_id IS NULL OR t.status='POSTED'
GROUP BY e.user_id,e.id,e.money_binder_id,e.name;

CREATE OR REPLACE VIEW v_income_plan_execution WITH (security_invoker=true) AS
WITH planned AS (
    SELECT user_id,plan_version_id,SUM(planned_amount) AS planned_total
    FROM income_plan_allocations
    GROUP BY user_id,plan_version_id
), executed AS (
    SELECT ipa.user_id,ipa.plan_version_id,SUM(ta.allocated_amount) AS executed_total
    FROM income_plan_allocations ipa
    JOIN transaction_allocations ta
      ON ta.user_id=ipa.user_id AND ta.plan_allocation_id=ipa.id
    JOIN transactions t
      ON t.user_id=ta.user_id AND t.id=ta.transaction_id
     AND t.status='POSTED'
    GROUP BY ipa.user_id,ipa.plan_version_id
)
SELECT
    ipv.user_id,
    ipv.id AS plan_version_id,
    ipv.income_plan_id,
    ipv.version_number,
    COALESCE(p.planned_total,0) AS planned_total,
    COALESCE(e.executed_total,0) AS executed_total
FROM income_plan_versions ipv
LEFT JOIN planned p ON p.user_id=ipv.user_id AND p.plan_version_id=ipv.id
LEFT JOIN executed e ON e.user_id=ipv.user_id AND e.plan_version_id=ipv.id;
