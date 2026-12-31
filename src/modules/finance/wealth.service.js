import {
    fail,uuid,text,optionalText,amount,date,
    currency,choice,priority,body,
    one,rows,audit,account,movement
} from './finance.core.js';

export async function createGoal(c,u,d) {

    body(d,[
        'name','description','target_amount','currency',
        'target_date','priority','linked_account_id'
    ]);

    const code = currency(d.currency);

    let linked = null;

    if (d.linked_account_id) {
        const acc = await account(c,u,d.linked_account_id);

        if (acc.currency !== code) fail('Goal currency mismatch');

        linked = acc.id;
    }

    const goal = await one(c,
        `INSERT INTO goals (
            user_id,name,description,target_amount,
            currency,target_date,priority,linked_account_id
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
            u,text(d.name),optionalText(d.description),
            amount(d.target_amount),code,
            d.target_date ? date(d.target_date) : null,
            priority(d.priority),linked
        ]
    );

    return audit(c,u,'GOAL','CREATE',goal);
}

export async function goals(c,u) {

    return rows(c,
        `SELECT g.*,
                v.net_contributions,
                v.remaining_amount,
                v.progress_percent
         FROM goals g
         JOIN v_goal_progress v
           ON v.user_id=g.user_id AND v.goal_id=g.id
         WHERE g.user_id=$1
         ORDER BY g.priority,g.created_at`,
        [u]
    );
}

// Goal events reference existing posted financial movements
export async function goalEvent(c,u,id,d) {

    body(d,['transaction_id','event_type','amount','description']);

    const type = choice(d.event_type,['CONTRIBUTION','WITHDRAWAL']);
    const value = amount(d.amount);

    const goal = await one(c,
        `SELECT * FROM goals
         WHERE user_id=$1 AND id=$2
         FOR UPDATE`,
        [u,uuid(id)]
    );

    if (!['ACTIVE','COMPLETED'].includes(goal.status)) {
        fail('Goal is unavailable',409);
    }

    if (!goal.linked_account_id) {
        fail('A linked savings account is required',409);
    }

    await account(c,u,goal.linked_account_id);

    const tx = await one(c,
        `SELECT t.id,t.transaction_date,
            ABS(e.signed_amount) >= $4::numeric + COALESCE((
                SELECT SUM(ge.amount)
                FROM goal_events ge
                WHERE ge.user_id=t.user_id
                  AND ge.transaction_id=t.id
                  AND ge.event_type=$5
            ),0) AS allowed
         FROM transactions t
         JOIN transaction_entries e
           ON e.user_id=t.user_id AND e.transaction_id=t.id
         WHERE t.user_id=$1 AND t.id=$2
           AND e.account_id=$3
           AND t.currency=$6
           AND t.status='POSTED'
           AND t.transaction_type<>'REVERSAL'
           AND (
               ($5='CONTRIBUTION' AND e.signed_amount>0)
               OR ($5='WITHDRAWAL' AND e.signed_amount<0)
           )
           AND NOT EXISTS (
               SELECT 1 FROM transactions r
               WHERE r.user_id=t.user_id
                 AND r.reversal_of_id=t.id
                 AND r.status='POSTED'
           )
         FOR UPDATE OF t`,
        [
            u,uuid(d.transaction_id),
            goal.linked_account_id,value,type,goal.currency
        ]
    );

    if (!tx.allowed) {
        fail('Goal event exceeds available movement',409);
    }

    if (type === 'WITHDRAWAL') {

        const progress = await one(c,
            `SELECT net_contributions >= $3::numeric AS allowed
             FROM v_goal_progress
             WHERE user_id=$1 AND goal_id=$2`,
            [u,id,value]
        );

        if (!progress.allowed) {
            fail('Withdrawal exceeds goal savings',409);
        }
    }

    const event = await one(c,
        `INSERT INTO goal_events (
            user_id,goal_id,transaction_id,
            event_type,amount,event_date,description
         )
         SELECT $1,$2,$3,$4,$5,transaction_date,$6
         FROM transactions
         WHERE user_id=$1 AND id=$3
         RETURNING *`,
        [u,id,tx.id,type,value,optionalText(d.description)]
    );

    await c.query(
        `UPDATE goals g
         SET status=CASE
             WHEN v.net_contributions>=g.target_amount
               THEN 'COMPLETED'
             ELSE 'ACTIVE'
         END,updated_at=NOW()
         FROM v_goal_progress v
         WHERE g.user_id=$1 AND g.id=$2
           AND v.user_id=g.user_id AND v.goal_id=g.id`,
        [u,id]
    );

    return audit(c,u,'GOAL_EVENT','CREATE',event);
}

export async function goalSchedule(c,u,id,d) {

    body(d,['scheduled_amount','frequency','next_due_date']);

    await one(c,
        `SELECT id FROM goals
         WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
         FOR UPDATE`,
        [u,uuid(id)]
    );

    const result = await one(c,
        `INSERT INTO goal_schedules (
            user_id,goal_id,scheduled_amount,
            frequency,next_due_date
         )
         VALUES ($1,$2,$3,$4,$5)
         RETURNING *`,
        [
            u,id,amount(d.scheduled_amount),
            choice(d.frequency,[
                'WEEKLY','FORTNIGHTLY','MONTHLY','CUSTOM'
            ]),
            date(d.next_due_date)
        ]
    );

    return audit(c,u,'GOAL_SCHEDULE','CREATE',result);
}

export async function createContact(c,u,d) {

    body(d,['name','contact_type','phone_number','email','notes']);

    const result = await one(c,
        `INSERT INTO contacts (
            user_id,name,contact_type,phone_number,email,notes
         )
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING *`,
        [
            u,text(d.name),
            choice(d.contact_type ?? 'INDIVIDUAL',[
                'INDIVIDUAL','ORGANIZATION'
            ]),
            d.phone_number ? text(d.phone_number,30) : null,
            d.email ? text(d.email,255) : null,
            optionalText(d.notes)
        ]
    );

    return audit(c,u,'CONTACT','CREATE',result);
}

export async function contacts(c,u) {
    return rows(c,
        `SELECT * FROM contacts
         WHERE user_id=$1
         ORDER BY LOWER(name),id`,
        [u]
    );
}

export async function createDebt(c,u,d,key) {

    body(d,[
        'contact_id','name','debt_type','original_amount',
        'currency','registration_type','description',
        'debt_date','due_date','account_id'
    ]);

    await one(c,
        `SELECT id FROM contacts
         WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
         FOR SHARE`,
        [u,uuid(d.contact_id)]
    );

    const type = choice(d.debt_type,['PAYABLE','RECEIVABLE']);
    const registration = choice(
        d.registration_type ?? 'NEW',['NEW','EXISTING']
    );

    const value = amount(d.original_amount);
    const code = currency(d.currency);
    const start = date(d.debt_date);
    const due = d.due_date ? date(d.due_date) : null;

    if (due && due < start) fail('Invalid debt due date');

    const debt = await one(c,
        `INSERT INTO debts (
            user_id,contact_id,name,debt_type,
            original_amount,currency,registration_type,
            description,debt_date,due_date
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
            u,d.contact_id,text(d.name),type,value,code,
            registration,optionalText(d.description),start,due
        ]
    );

    if (registration === 'NEW') {

        const tx = await movement(c,u,{
            account_id:uuid(d.account_id),
            amount:value,
            currency:code,
            debit:type === 'RECEIVABLE',
            type:type === 'PAYABLE' ? 'BORROWING' : 'LENDING',
            description:debt.name,
            key
        });

        await c.query(
            `INSERT INTO debt_events (
                user_id,debt_id,transaction_id,
                event_type,amount,event_date
             )
             VALUES ($1,$2,$3,'ORIGINATION',$4,$5)`,
            [u,debt.id,tx.id,value,tx.transaction_date]
        );

        debt.transaction_id = tx.id;
    }

    return audit(c,u,'DEBT','CREATE',debt);
}

export async function debts(c,u) {
    return rows(c,
        `SELECT d.*,ct.name AS contact_name,
                v.outstanding_amount
         FROM debts d
         JOIN contacts ct
           ON ct.user_id=d.user_id AND ct.id=d.contact_id
         JOIN v_debt_balances v
           ON v.user_id=d.user_id AND v.debt_id=d.id
         WHERE d.user_id=$1
         ORDER BY d.due_date NULLS LAST,d.id`,
        [u]
    );
}

export async function settleDebt(c,u,id,d,key) {

    body(d,['amount','account_id','description']);

    const value = amount(d.amount);

    const debt = await one(c,
        `SELECT * FROM debts
         WHERE user_id=$1 AND id=$2 AND status='ACTIVE'
         FOR UPDATE`,
        [u,uuid(id)]
    );

    const balance = await one(c,
        `SELECT
            outstanding_amount >= $3::numeric AS allowed,
            outstanding_amount = $3::numeric AS complete
         FROM v_debt_balances
         WHERE user_id=$1 AND debt_id=$2`,
        [u,id,value]
    );

    if (!balance.allowed) fail('Payment exceeds outstanding debt',409);

    const payable = debt.debt_type === 'PAYABLE';

    const tx = await movement(c,u,{
        account_id:uuid(d.account_id),
        currency:debt.currency,
        amount:value,
        debit:payable,
        type:payable ? 'DEBT_REPAYMENT' : 'DEBT_RECOVERY',
        description:optionalText(d.description) ?? debt.name,
        key
    });

    const result = await one(c,
        `INSERT INTO debt_events (
            user_id,debt_id,transaction_id,
            event_type,amount,event_date,description
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [
            u,id,tx.id,
            payable ? 'REPAYMENT' : 'RECOVERY',
            value,tx.transaction_date,optionalText(d.description)
        ]
    );

    if (balance.complete) {
        await c.query(
            `UPDATE debts SET status='SETTLED',updated_at=NOW()
             WHERE user_id=$1 AND id=$2`,
            [u,id]
        );
    }

    return audit(c,u,'DEBT_EVENT','CREATE',result);
}
