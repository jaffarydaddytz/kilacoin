-- Reference queries for the KilaCoin API.
-- Bind parameters; never interpolate user input into SQL strings.
-- These examples assume the authenticated user_id is obtained from verified JWT claims.

-- 1. Account balances
SELECT account_id, account_name, currency, current_balance
FROM v_account_balances
WHERE user_id = $1
ORDER BY account_name;

-- 2. Expected income and receipt progress
SELECT expected_income_id, expected_amount, received_amount,
       remaining_expected_amount, currency, status
FROM v_expected_income_progress
WHERE user_id = $1
ORDER BY expected_income_id;

-- 3. Transaction history with account movements
SELECT t.id, t.transaction_type, t.transaction_date, t.amount,
       t.currency, t.description, t.status,
       COALESCE(jsonb_agg(jsonb_build_object(
           'account_id', te.account_id,
           'signed_amount', te.signed_amount,
           'currency', te.currency
       )) FILTER (WHERE te.id IS NOT NULL), '[]'::jsonb) AS entries
FROM transactions t
LEFT JOIN transaction_entries te
  ON te.user_id=t.user_id AND te.transaction_id=t.id
WHERE t.user_id=$1
GROUP BY t.id
ORDER BY t.transaction_date DESC, t.recorded_at DESC
LIMIT $2 OFFSET $3;

-- 4. Budget performance
SELECT budget_id, budget_item_id, category_id, item_name,
       allocated_amount, linked_actual_amount, remaining_amount
FROM v_budget_performance
WHERE user_id=$1
ORDER BY budget_id, item_name;

-- 5. Savings goal progress
SELECT goal_id, name, target_amount, net_contributions,
       remaining_amount, progress_percent, currency
FROM v_goal_progress
WHERE user_id=$1
ORDER BY target_date NULLS LAST, priority, name;

-- 6. Debt balances
SELECT debt_id, name, debt_type, original_amount,
       outstanding_amount, currency, status
FROM v_debt_balances
WHERE user_id=$1
ORDER BY outstanding_amount DESC;

-- 7. Envelope reserved balances (not additional account assets)
SELECT envelope_id, money_binder_id, name, reserved_balance
FROM v_envelope_balances
WHERE user_id=$1
ORDER BY name;

-- 8. Income plan execution by finalized version
SELECT plan_version_id, income_plan_id, version_number,
       planned_total, executed_total,
       CASE WHEN planned_total=0 THEN NULL
            ELSE ROUND(executed_total/planned_total*100,2)
       END AS execution_percent
FROM v_income_plan_execution
WHERE user_id=$1
ORDER BY income_plan_id, version_number DESC;

-- 9. Set tenant context safely for one checked-out connection and transaction:
-- BEGIN;
-- SELECT set_config('app.user_id', $1, true);
-- ... all tenant-scoped reads/writes on this same connection ...
-- COMMIT;
