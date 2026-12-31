import {
    fail,uuid,text,optionalText,amount,
    date,currency,choice,body,
    one,rows,audit,account,movement
} from './finance.core.js';

export async function createBudget(c,u,d) {

    body(d,[
        'name','currency','description',
        'start_date','end_date','account_id'
    ]);

    const start = date(d.start_date);
    const end = date(d.end_date);
    const code = currency(d.currency);

    if (end < start) fail('Invalid budget dates');

    let accountId = null;

    if (d.account_id) {
        const acc = await account(c,u,d.account_id);

        if (acc.currency !== code) fail('Budget currency mismatch');

        accountId = acc.id;
    }

    const result = await one(c,
        `INSERT INTO budgets (
            user_id,name,description,
            start_date,end_date,currency,account_id,status
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,'ACTIVE')
         RETURNING *`,
        [
            u,text(d.name),optionalText(d.description),
            start,end,code,accountId
        ]
    );

    return audit(c,u,'BUDGET','CREATE',result);
}

export async function addBudgetItem(c,u,id,d) {

    body(d,['category_id','name','allocated_amount','description']);

    await one(c,
        `SELECT id FROM budgets
         WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
         FOR UPDATE`,
        [u,uuid(id)]
    );

    const category = await one(c,
        `SELECT id,name FROM categories
         WHERE user_id=$1 AND id=$2
           AND category_type='EXPENSE' AND status='ACTIVE'
         FOR SHARE`,
        [u,uuid(d.category_id)]
    );

    const item = await one(c,
        `INSERT INTO budget_items (
            user_id,budget_id,category_id,
            name,allocated_amount,description
         )
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING *`,
        [
            u,id,category.id,
            d.name ? text(d.name) : category.name,
            amount(d.allocated_amount),
            optionalText(d.description)
        ]
    );

    return audit(c,u,'BUDGET_ITEM','CREATE',item);
}

export async function budgets(c,u) {
    return rows(c,
        `SELECT * FROM budgets
         WHERE user_id=$1
         ORDER BY start_date DESC,id`,
        [u]
    );
}

// Automatically calculate spending by matching expense category
export async function budgetPerformance(c,u,id) {

    const budget = await one(c,
        `SELECT * FROM budgets WHERE user_id=$1 AND id=$2`,
        [u,uuid(id)]
    );

    const items = await rows(c,
        `SELECT
            bi.id,bi.name,bi.category_id,
            bi.allocated_amount,
            spending.actual_amount,
            bi.allocated_amount-spending.actual_amount
                AS remaining_amount,
            spending.actual_amount>bi.allocated_amount
                AS over_budget
         FROM budget_items bi
         JOIN budgets b
           ON b.user_id=bi.user_id AND b.id=bi.budget_id
         CROSS JOIN LATERAL (
            SELECT COALESCE(SUM(t.amount),0) AS actual_amount
            FROM transactions t
            WHERE t.user_id=b.user_id
              AND t.category_id=bi.category_id
              AND t.transaction_type='EXPENSE'
              AND t.status='POSTED'
              AND t.currency=b.currency
              AND t.transaction_date>=b.start_date
              AND (b.end_date IS NULL OR t.transaction_date<=b.end_date)
              AND NOT EXISTS (
                  SELECT 1 FROM transactions r
                  WHERE r.user_id=t.user_id
                    AND r.reversal_of_id=t.id
                    AND r.status='POSTED'
              )
              AND (
                  b.account_id IS NULL OR EXISTS (
                      SELECT 1 FROM transaction_entries e
                      WHERE e.user_id=t.user_id
                        AND e.transaction_id=t.id
                        AND e.account_id=b.account_id
                  )
              )
         ) spending
         WHERE bi.user_id=$1 AND bi.budget_id=$2
         ORDER BY bi.name,bi.id`,
        [u,id]
    );

    return {...budget,items};
}

// Financial decisions with mandatory 48-hour reflection
export async function createDecision(c,u,d) {

    body(d,[
        'title','proposed_amount','currency',
        'reason','alternatives','goal_impact'
    ]);

    const result = await one(c,
        `INSERT INTO financial_decisions (
            user_id,title,proposed_amount,currency,
            reason,alternatives,goal_impact,
            reflection_started_at,reflection_ends_at
         )
         VALUES (
            $1,$2,$3,$4,$5,$6,$7,
            NOW(),NOW()+INTERVAL '48 hours'
         )
         RETURNING *`,
        [
            u,text(d.title),amount(d.proposed_amount),
            currency(d.currency),text(d.reason,2000),
            optionalText(d.alternatives),
            optionalText(d.goal_impact)
        ]
    );

    return audit(c,u,'FINANCIAL_DECISION','CREATE',result);
}

export async function decisions(c,u) {

    return rows(c,
        `SELECT *,
            GREATEST(
                EXTRACT(EPOCH FROM reflection_ends_at-NOW()),0
            )::bigint AS remaining_seconds,
            NOW()>=reflection_ends_at AS reflection_complete
         FROM financial_decisions
         WHERE user_id=$1
         ORDER BY created_at DESC`,
        [u]
    );
}

export async function decide(c,u,id,d) {

    body(d,['decision','reason']);

    const decision = choice(d.decision,[
        'APPROVED','REJECTED','DEFERRED','CANCELLED'
    ]);

    const existing = await one(c,
        `SELECT *,NOW()>=reflection_ends_at AS ready
         FROM financial_decisions
         WHERE user_id=$1 AND id=$2
         FOR UPDATE`,
        [u,uuid(id)]
    );

    if (!['REFLECTING','DEFERRED'].includes(existing.status)) {
        fail('Decision is already finalized',409);
    }

    if (decision === 'APPROVED' && !existing.ready) {
        fail('Complete the 48-hour reflection period first',409);
    }

    const updated = await one(c,
        `UPDATE financial_decisions
         SET status=$3::varchar,
             decision_reason=$4,
             decided_at=NOW(),
             reflection_ends_at=CASE
                 WHEN $3::varchar='DEFERRED'
                    THEN NOW()+INTERVAL '48 hours'
                 ELSE reflection_ends_at
             END,
             updated_at=NOW()
         WHERE user_id=$1 AND id=$2
         RETURNING *`,
        [u,id,decision,text(d.reason,2000)]
    );

    return audit(c,u,'FINANCIAL_DECISION',decision,updated,existing);
}

export async function executeDecision(c,u,id,d) {

    body(d,['transaction_id']);

    const decision = await one(c,
        `SELECT * FROM financial_decisions
         WHERE user_id=$1 AND id=$2 AND status='APPROVED'
         FOR UPDATE`,
        [u,uuid(id)]
    );

    const tx = await one(c,
        `SELECT id FROM transactions
         WHERE user_id=$1 AND id=$2
           AND transaction_type='EXPENSE'
           AND status='POSTED'
           AND currency=$3
           AND amount<=$4::numeric
           AND recorded_at>=$5
           AND occurred_at>=$5
         FOR UPDATE`,
        [
            u,uuid(d.transaction_id),decision.currency,
            decision.proposed_amount,decision.decided_at
        ]
    );

    const existing = await rows(c,
        `SELECT id FROM financial_decisions
         WHERE user_id=$1 AND execution_transaction_id=$2
         UNION ALL
         SELECT id FROM transactions
         WHERE user_id=$1 AND reversal_of_id=$2 AND status='POSTED'`,
        [u,tx.id]
    );

    if (existing.length) fail('Expense unavailable for execution',409);

    const result = await one(c,
        `UPDATE financial_decisions
         SET status='EXECUTED',
             execution_transaction_id=$3,updated_at=NOW()
         WHERE user_id=$1 AND id=$2
         RETURNING *`,
        [u,id,tx.id]
    );

    return audit(c,u,'FINANCIAL_DECISION','EXECUTE',result,decision);
}

// Compare actual observed money with recorded balances
export async function reconcile(c,u,d) {

    body(d,['account_id','observed_balance','reason']);

    const acc = await account(c,u,d.account_id);

    const result = await one(c,
        `INSERT INTO reconciliations (
            user_id,account_id,reconciled_at,recorded_balance,
            observed_balance,difference_amount,currency,reason
         )
         SELECT $1,$2,statement_timestamp(),current_balance,
                $3::numeric,$3::numeric-current_balance,$4,$5
         FROM v_account_balances
         WHERE user_id=$1 AND account_id=$2
         RETURNING *`,
        [
            u,acc.id,amount(d.observed_balance,true),
            acc.currency,text(d.reason,2000)
        ]
    );

    return audit(c,u,'RECONCILIATION','CREATE',result);
}

export async function reconciliations(c,u) {
    return rows(c,
        `SELECT * FROM reconciliations
         WHERE user_id=$1
         ORDER BY reconciled_at DESC`,
        [u]
    );
}

export async function confirmReconciliation(c,u,id,key) {

    const rec = await one(c,
        `SELECT *,
            ABS(difference_amount) AS adjustment,
            difference_amount<0 AS debit,
            difference_amount<>0 AS requires_adjustment
         FROM reconciliations
         WHERE user_id=$1 AND id=$2 AND status='REVIEW'
         FOR UPDATE`,
        [u,uuid(id)]
    );

    await account(c,u,rec.account_id);

    const check = await one(c,
        `SELECT current_balance=$3::numeric AS unchanged
         FROM v_account_balances
         WHERE user_id=$1 AND account_id=$2`,
        [u,rec.account_id,rec.recorded_balance]
    );

    if (!check.unchanged) {
        fail('Account balance changed. Reconcile again.',409);
    }

    let tx = null;

    if (rec.requires_adjustment) {
        tx = await movement(c,u,{
            account_id:rec.account_id,
            amount:rec.adjustment,
            currency:rec.currency,
            debit:rec.debit,
            type:'ADJUSTMENT',
            description:rec.reason,
            key
        });
    }

    const updated = await one(c,
        `UPDATE reconciliations
         SET status='CONFIRMED',
             adjustment_transaction_id=$3
         WHERE user_id=$1 AND id=$2
         RETURNING *`,
        [u,id,tx?.id ?? null]
    );

    return audit(c,u,'RECONCILIATION','CONFIRM',updated,rec);
}

export async function cancelReconciliation(c,u,id) {

    const result = await one(c,
        `UPDATE reconciliations
         SET status='CANCELLED'
         WHERE user_id=$1 AND id=$2 AND status='REVIEW'
         RETURNING *`,
        [u,uuid(id)]
    );

    return audit(c,u,'RECONCILIATION','CANCEL',result);
}
