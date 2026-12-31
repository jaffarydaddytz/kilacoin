import {
    fail, uuid, text, optionalText, amount,
    date, currency, choice, priority, body,
    one, rows, audit
} from './finance.core.js';

export async function createExpected(c,u,d) {

    body(d,[
        'income_source_id','expected_amount','expected_date',
        'currency','confidence','description'
    ]);

    await one(c,
        `SELECT id FROM income_sources
         WHERE user_id=$1 AND id=$2
           AND status='ACTIVE' FOR SHARE`,
        [u,uuid(d.income_source_id)]
    );

    const result = await one(c,
        `INSERT INTO expected_incomes (
            user_id,income_source_id,expected_amount,
            expected_date,currency,confidence,description
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [
            u,d.income_source_id,amount(d.expected_amount),
            date(d.expected_date),currency(d.currency),
            choice(d.confidence ?? 'EXPECTED',[
                'EXPECTED','CONFIRMED','LIKELY','UNCERTAIN'
            ]),
            optionalText(d.description)
        ]
    );

    return audit(c,u,'EXPECTED_INCOME','CREATE',result);
}

export async function expectedList(c,u) {
    return rows(c,
        `SELECT e.*,s.name AS source_name,
                v.received_amount,v.remaining_expected_amount
         FROM expected_incomes e
         JOIN income_sources s
           ON s.user_id=e.user_id AND s.id=e.income_source_id
         JOIN v_expected_income_progress v
           ON v.user_id=e.user_id AND v.expected_income_id=e.id
         WHERE e.user_id=$1
         ORDER BY e.expected_date,e.id`,
        [u]
    );
}

export async function createPlan(c,u,d) {

    body(d,[
        'name','cycle_start','cycle_end',
        'currency','expected_income_id'
    ]);

    const start = date(d.cycle_start);
    const end = d.cycle_end ? date(d.cycle_end) : null;

    if (end && end < start) fail('Invalid plan period');

    let expected = null;

    if (d.expected_income_id != null) {

        expected = await one(c,
            `SELECT id,currency FROM expected_incomes
             WHERE user_id=$1 AND id=$2
               AND status IN ('EXPECTED','PARTIALLY_RECEIVED')
             FOR UPDATE`,
            [u,uuid(d.expected_income_id)]
        );

        const existing = await rows(c,
            `SELECT id FROM income_plans
             WHERE user_id=$1 AND expected_income_id=$2
               AND status <> 'CANCELLED'`,
            [u,expected.id]
        );

        if (existing.length) {
            fail('Expected income already has a plan',409);
        }
    }

    const code = currency(d.currency ?? expected?.currency);

    if (expected && expected.currency !== code) {
        fail('Plan currency mismatch');
    }

    const plan = await one(c,
        `INSERT INTO income_plans (
            user_id,name,cycle_start,cycle_end,
            currency,expected_income_id
         )
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING *`,
        [u,text(d.name),start,end,code,expected?.id ?? null]
    );

    const version = await one(c,
        `INSERT INTO income_plan_versions (
            user_id,income_plan_id,version_number
         )
         VALUES ($1,$2,1)
         RETURNING *`,
        [u,plan.id]
    );

    return audit(c,u,'INCOME_PLAN','CREATE',{
        ...plan,version
    });
}

export async function plans(c,u) {
    return rows(c,
        `SELECT p.*,v.id AS version_id,
                x.planned_total,x.executed_total,
                e.expected_amount,
                e.expected_amount-x.planned_total AS unallocated_amount
         FROM income_plans p
         JOIN income_plan_versions v
           ON v.user_id=p.user_id
          AND v.income_plan_id=p.id
          AND v.version_number=p.current_version
         JOIN v_income_plan_execution x
           ON x.user_id=v.user_id AND x.plan_version_id=v.id
         LEFT JOIN expected_incomes e
           ON e.user_id=p.user_id AND e.id=p.expected_income_id
         WHERE p.user_id=$1
         ORDER BY p.cycle_start DESC,p.id`,
        [u]
    );
}

async function lockedPlan(c,u,id) {

    return one(c,
        `SELECT p.*,v.id AS version_id,
                v.status AS version_status,
                v.reflection_ends_at
         FROM income_plans p
         JOIN income_plan_versions v
           ON v.user_id=p.user_id
          AND v.income_plan_id=p.id
          AND v.version_number=p.current_version
         WHERE p.user_id=$1 AND p.id=$2
         FOR UPDATE OF p,v`,
        [u,uuid(id)]
    );
}

export async function planDetails(c,u,id) {

    const plan = await one(c,
        `SELECT * FROM income_plans
         WHERE user_id=$1 AND id=$2`,
        [u,uuid(id)]
    );

    const versions = await rows(c,
        `SELECT v.*,x.planned_total,x.executed_total
         FROM income_plan_versions v
         JOIN v_income_plan_execution x
           ON x.user_id=v.user_id AND x.plan_version_id=v.id
         WHERE v.user_id=$1 AND v.income_plan_id=$2
         ORDER BY v.version_number DESC`,
        [u,id]
    );

    const allocations = await rows(c,
        `SELECT a.*,d.name AS destination_name,
                v.version_number
         FROM income_plan_allocations a
         JOIN income_plan_versions v
           ON v.user_id=a.user_id AND v.id=a.plan_version_id
         JOIN allocation_destinations d
           ON d.user_id=a.user_id AND d.id=a.destination_id
         WHERE a.user_id=$1 AND v.income_plan_id=$2
         ORDER BY v.version_number DESC,a.priority,a.id`,
        [u,id]
    );

    return {...plan,versions,allocations};
}

export async function addPlanAllocation(c,u,id,d) {

    body(d,[
        'destination_id','planned_amount',
        'priority','description'
    ]);

    const plan = await lockedPlan(c,u,id);

    if (plan.version_status !== 'DRAFT' || plan.status !== 'DRAFT') {
        fail('Only draft plans can be edited',409);
    }

    const value = amount(d.planned_amount);

    await one(c,
        `SELECT id FROM allocation_destinations
         WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
         FOR SHARE`,
        [u,uuid(d.destination_id)]
    );

    const totals = await one(c,
        `SELECT
            COUNT(*) FILTER (
                WHERE destination_id=$3
            )::int AS duplicates,
            COALESCE(SUM(planned_amount),0)+$4::numeric
                AS new_total
         FROM income_plan_allocations
         WHERE user_id=$1 AND plan_version_id=$2`,
        [u,plan.version_id,d.destination_id,value]
    );

    if (totals.duplicates) {
        fail('Destination already included',409);
    }

    if (plan.expected_income_id) {

        const check = await one(c,
            `SELECT expected_amount >= $3::numeric AS allowed
             FROM expected_incomes
             WHERE user_id=$1 AND id=$2
               AND status <> 'CANCELLED'`,
            [u,plan.expected_income_id,totals.new_total]
        );

        if (!check.allowed) {
            fail('Planned allocations exceed expected income',409);
        }
    }

    const result = await one(c,
        `INSERT INTO income_plan_allocations (
            user_id,plan_version_id,destination_id,
            planned_amount,currency,priority,description
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [
            u,plan.version_id,d.destination_id,
            value,plan.currency,priority(d.priority),
            optionalText(d.description)
        ]
    );

    return audit(c,u,'PLAN_ALLOCATION','CREATE',result);
}

export async function removePlanAllocation(c,u,id,allocationId) {

    const plan = await lockedPlan(c,u,id);

    if (plan.version_status !== 'DRAFT') {
        fail('Finalized allocations are protected',409);
    }

    const removed = await one(c,
        `DELETE FROM income_plan_allocations
         WHERE user_id=$1 AND plan_version_id=$2 AND id=$3
         RETURNING *`,
        [u,plan.version_id,uuid(allocationId)]
    );

    return audit(c,u,'PLAN_ALLOCATION','REMOVE',removed);
}

export async function finalizePlan(c,u,id) {

    const plan = await lockedPlan(c,u,id);

    if (plan.status !== 'DRAFT') {
        fail('Plan is not a draft',409);
    }

    const totals = await one(c,
        `SELECT COUNT(*)::int AS total
         FROM income_plan_allocations
         WHERE user_id=$1 AND plan_version_id=$2`,
        [u,plan.version_id]
    );

    if (!totals.total) {
        fail('Add at least one planned allocation',409);
    }

    await c.query(
        `UPDATE income_plan_versions
         SET status='FINALIZED',finalized_at=NOW()
         WHERE user_id=$1 AND id=$2`,
        [u,plan.version_id]
    );

    const updated = await one(c,
        `UPDATE income_plans
         SET status='AWAITING_INCOME',updated_at=NOW()
         WHERE user_id=$1 AND id=$2
         RETURNING *`,
        [u,id]
    );

    return audit(c,u,'INCOME_PLAN','FINALIZE',updated,plan);
}

export async function revisePlan(c,u,id,d) {

    body(d,['reason']);

    const plan = await lockedPlan(c,u,id);

    if (plan.status !== 'AWAITING_INCOME') {
        fail('Only unexecuted finalized plans can be revised',409);
    }

    const next = await one(c,
        `INSERT INTO income_plan_versions (
            user_id,income_plan_id,version_number,revision_reason
         )
         VALUES ($1,$2,$3,$4)
         RETURNING *`,
        [u,id,plan.current_version+1,text(d.reason,2000)]
    );

    await c.query(
        `INSERT INTO income_plan_allocations (
            user_id,plan_version_id,destination_id,
            planned_amount,currency,priority,description
         )
         SELECT user_id,$3,destination_id,
                planned_amount,currency,priority,description
         FROM income_plan_allocations
         WHERE user_id=$1 AND plan_version_id=$2`,
        [u,plan.version_id,next.id]
    );

    const updated = await one(c,
        `UPDATE income_plans
         SET current_version=$3,status='DRAFT',updated_at=NOW()
         WHERE user_id=$1 AND id=$2
         RETURNING *`,
        [u,id,next.version_number]
    );

    return audit(c,u,'INCOME_PLAN','REVISE',updated,plan);
}

// Link an actual recorded payday to expected income
export async function linkReceipt(c,u,id,d) {

    body(d,['receipt_id']);

    const expected = await one(c,
        `SELECT * FROM expected_incomes
         WHERE user_id=$1 AND id=$2
         FOR UPDATE`,
        [u,uuid(id)]
    );

    if (!['EXPECTED','PARTIALLY_RECEIVED'].includes(expected.status)) {
        fail('Expected income unavailable',409);
    }

    const receipt = await one(c,
        `SELECT r.*
         FROM income_receipts r
         JOIN transactions t
           ON t.user_id=r.user_id AND t.id=r.transaction_id
         WHERE r.user_id=$1 AND r.id=$2
           AND t.status='POSTED'
           AND t.transaction_type='INCOME'
           AND NOT EXISTS (
               SELECT 1 FROM transactions rev
               WHERE rev.user_id=t.user_id
                 AND rev.reversal_of_id=t.id
                 AND rev.status='POSTED'
           )
         FOR UPDATE OF r,t`,
        [u,uuid(d.receipt_id)]
    );

    if (receipt.expected_income_id) {
        fail('Receipt already linked',409);
    }

    if (receipt.currency !== expected.currency) {
        fail('Receipt currency mismatch');
    }

    await c.query(
        `UPDATE income_receipts
         SET expected_income_id=$3
         WHERE user_id=$1 AND id=$2`,
        [u,receipt.id,id]
    );

    const updated = await one(c,
        `UPDATE expected_incomes e
         SET status=CASE
             WHEN v.received_amount>=e.expected_amount
                 THEN 'RECEIVED'
             ELSE 'PARTIALLY_RECEIVED'
         END,updated_at=NOW()
         FROM v_expected_income_progress v
         WHERE e.user_id=$1 AND e.id=$2
           AND v.user_id=e.user_id
           AND v.expected_income_id=e.id
         RETURNING e.*,v.received_amount`,
        [u,id]
    );

    return audit(c,u,'EXPECTED_INCOME','LINK_RECEIPT',{
        ...updated,receipt_id:receipt.id
    },expected);
}

// Match actual payday allocations to a finalized plan
export async function executePlan(c,u,id,d) {

    body(d,['receipt_id']);

    const plan = await lockedPlan(c,u,id);

    if (!['AWAITING_INCOME','EXECUTING'].includes(plan.status)) {
        fail('Finalize the income plan first',409);
    }

    const receipt = await one(c,
        `SELECT r.*
         FROM income_receipts r
         JOIN transactions t
           ON t.user_id=r.user_id AND t.id=r.transaction_id
         WHERE r.user_id=$1 AND r.id=$2
           AND t.status='POSTED'
           AND t.transaction_type='INCOME'
           AND NOT EXISTS (
               SELECT 1 FROM transactions rev
               WHERE rev.user_id=t.user_id
                 AND rev.reversal_of_id=t.id
                 AND rev.status='POSTED'
           )
         FOR UPDATE OF r,t`,
        [u,uuid(d.receipt_id)]
    );

    if (receipt.currency !== plan.currency) {
        fail('Currency mismatch');
    }

    if (
        plan.expected_income_id &&
        receipt.expected_income_id !== plan.expected_income_id
    ) {
        fail('Link this receipt to the expected income first',409);
    }

    const existing = await rows(c,
        `SELECT id FROM transaction_allocations
         WHERE user_id=$1 AND transaction_id=$2
           AND plan_allocation_id IS NOT NULL`,
        [u,receipt.transaction_id]
    );

    if (existing.length) {
        fail('Receipt already matched to a plan',409);
    }

    const matches = await rows(c,
        `SELECT
            a.id,
            pa.amount,
            a.planned_amount >= pa.amount + COALESCE((
                SELECT SUM(ta.allocated_amount)
                FROM transaction_allocations ta
                WHERE ta.user_id=a.user_id
                  AND ta.plan_allocation_id=a.id
            ),0) AS allowed
         FROM income_plan_allocations a
         JOIN payday_allocations pa
           ON pa.user_id=a.user_id
          AND pa.destination_id=a.destination_id
         WHERE a.user_id=$1
           AND a.plan_version_id=$2
           AND pa.income_receipt_id=$3
           AND pa.currency=a.currency`,
        [u,plan.version_id,receipt.id]
    );

    if (!matches.length) {
        fail('No matching payday allocations found',409);
    }

    for (const match of matches) {

        if (!match.allowed) {
            fail('Actual allocation exceeds planned amount',409);
        }

        await c.query(
            `INSERT INTO transaction_allocations (
                user_id,transaction_id,
                plan_allocation_id,allocated_amount
             )
             VALUES ($1,$2,$3,$4)`,
            [u,receipt.transaction_id,match.id,match.amount]
        );
    }

    const result = await one(c,
        `UPDATE income_plans
         SET status='EXECUTING',updated_at=NOW()
         WHERE user_id=$1 AND id=$2
         RETURNING *`,
        [u,id]
    );

    return audit(c,u,'INCOME_PLAN','EXECUTE',{
        ...result,
        receipt_id:receipt.id,
        matched_allocations:matches.length
    },plan);
}
