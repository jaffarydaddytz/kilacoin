import {
    fail,body,date,currency,choice,text,
    one,rows,audit
} from './finance.core.js';

export async function cashFlow(c,u,q) {

    const from = q.from ? date(q.from) : null;
    const to = q.to ? date(q.to) : null;

    if (from && to && from>to) fail('Invalid date range');

    return rows(c,
        `SELECT
            t.currency,
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='INCOME'
            ),0) AS total_income,
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='EXPENSE'
            ),0) AS total_expenses,
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='INCOME'
            ),0) -
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='EXPENSE'
            ),0) AS income_after_expenses,
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='TRANSFER'
            ),0) AS total_transferred,
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='BORROWING'
            ),0) AS total_borrowed,
            COALESCE(SUM(t.amount) FILTER (
                WHERE t.transaction_type='LENDING'
            ),0) AS total_lent
         FROM transactions t
         WHERE t.user_id=$1
           AND t.status='POSTED'
           AND t.transaction_type<>'REVERSAL'
           AND ($2::date IS NULL OR t.transaction_date >= $2)
           AND ($3::date IS NULL OR t.transaction_date <= $3)
           AND NOT EXISTS (
               SELECT 1 FROM transactions r
               WHERE r.user_id=t.user_id
                 AND r.reversal_of_id=t.id
                 AND r.status='POSTED'
           )
         GROUP BY t.currency
         ORDER BY t.currency`,
        [u,from,to]
    );
}

export async function spending(c,u,q) {

    const from = q.from ? date(q.from) : null;
    const to = q.to ? date(q.to) : null;

    if (from && to && from>to) fail('Invalid date range');

    return rows(c,
        `SELECT
            t.currency,
            cat.id AS category_id,
            cat.name AS category_name,
            COUNT(*)::int AS expense_count,
            SUM(t.amount) AS total_spent
         FROM transactions t
         JOIN categories cat
           ON cat.user_id=t.user_id AND cat.id=t.category_id
         WHERE t.user_id=$1
           AND t.transaction_type='EXPENSE'
           AND t.status='POSTED'
           AND ($2::date IS NULL OR t.transaction_date >= $2)
           AND ($3::date IS NULL OR t.transaction_date <= $3)
           AND NOT EXISTS (
               SELECT 1 FROM transactions r
               WHERE r.user_id=t.user_id
                 AND r.reversal_of_id=t.id
                 AND r.status='POSTED'
           )
         GROUP BY t.currency,cat.id,cat.name
         ORDER BY t.currency,total_spent DESC`,
        [u,from,to]
    );
}

export async function dashboard(c,u,q) {

    const balances = await rows(c,
        `SELECT
            v.currency,
            COUNT(*)::int AS account_count,
            SUM(v.current_balance) AS total_money
         FROM v_account_balances v
         WHERE v.user_id=$1
         GROUP BY v.currency`,
        [u]
    );

    const reservations = await rows(c,
        `SELECT a.currency,
                SUM(v.reserved_balance) AS total_reserved
         FROM v_envelope_balances v
         JOIN money_binders b
           ON b.user_id=v.user_id AND b.id=v.money_binder_id
         JOIN accounts a
           ON a.user_id=b.user_id AND a.id=b.account_id
         WHERE v.user_id=$1
         GROUP BY a.currency`,
        [u]
    );

    const goals = await rows(c,
        `SELECT currency,
                COUNT(*)::int AS goal_count,
                SUM(target_amount) AS target_total,
                SUM(net_contributions) AS saved_total
         FROM v_goal_progress
         WHERE user_id=$1
         GROUP BY currency`,
        [u]
    );

    const debts = await rows(c,
        `SELECT currency,
                COALESCE(SUM(outstanding_amount) FILTER (
                    WHERE debt_type='PAYABLE'
                ),0) AS money_owed,
                COALESCE(SUM(outstanding_amount) FILTER (
                    WHERE debt_type='RECEIVABLE'
                ),0) AS money_to_receive
         FROM v_debt_balances
         WHERE user_id=$1 AND status='ACTIVE'
         GROUP BY currency`,
        [u]
    );

    const projected = await rows(c,
        `SELECT currency,
                SUM(GREATEST(remaining_expected_amount,0))
                    AS remaining_expected
         FROM v_expected_income_progress
         WHERE user_id=$1
           AND status IN ('EXPECTED','PARTIALLY_RECEIVED')
         GROUP BY currency`,
        [u]
    );

    return {
        balances,
        reservations,
        goals,
        debts,
        projected,
        cash_flow:await cashFlow(c,u,q),
        spending:await spending(c,u,q)
    };
}

export async function settings(c,u) {
    return one(c,
        `SELECT currency,timezone,language,
                date_format,time_format,financial_cycle_start_day
         FROM user_settings
         WHERE user_id=$1`,
        [u]
    );
}

export async function updateSettings(c,u,d) {

    body(d,[
        'currency','timezone','language',
        'date_format','time_format','financial_cycle_start_day'
    ]);

    if (!Object.keys(d).length) fail('Empty preferences');

    const current = await one(c,
        `SELECT * FROM user_settings
         WHERE user_id=$1 FOR UPDATE`,
        [u]
    );

    const day = d.financial_cycle_start_day ??
        current.financial_cycle_start_day;

    if (!Number.isInteger(day) || day<1 || day>31) {
        fail('Invalid financial cycle day');
    }

    const timezone = text(d.timezone ?? current.timezone,100);

    const zones = await rows(c,
        `SELECT name FROM pg_timezone_names WHERE name=$1`,
        [timezone]
    );

    if (!zones.length) fail('Unknown timezone');

    const result = await one(c,
        `UPDATE user_settings
         SET currency=$2,
             timezone=$3,
             language=$4,
             date_format=$5,
             time_format=$6,
             financial_cycle_start_day=$7,
             updated_at=NOW()
         WHERE user_id=$1
         RETURNING *`,
        [
            u,
            currency(d.currency ?? current.currency),
            timezone,
            choice(d.language ?? current.language,['en','sw']),
            choice(d.date_format ?? current.date_format,[
                'DD/MM/YYYY','MM/DD/YYYY','YYYY-MM-DD'
            ]),
            choice(d.time_format ?? current.time_format,['12h','24h']),
            day
        ]
    );

    return audit(c,u,'USER_SETTINGS','UPDATE',result,current);
}
