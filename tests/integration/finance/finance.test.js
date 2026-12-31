import 'dotenv/config';

import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { pool } from '../../../src/config/database.js';

import * as planning from '../../../src/modules/finance/planning.service.js';
import * as wealth from '../../../src/modules/finance/wealth.service.js';
import * as controls from '../../../src/modules/finance/controls.service.js';
import * as reports from '../../../src/modules/finance/reports.service.js';

test('KilaCoin remaining financial modules', async t => {

    const client = await pool.connect();
    const run = randomUUID();

    async function query(sql,values = []) {
        return (await client.query(sql,values)).rows[0];
    }

    async function reject(operation,status) {

        let caught;

        try {
            await operation();
        } catch (error) {
            caught = error;
        }

        if (caught?.statusCode !== status) {
            throw new Error(
                `Expected ${status}, received ${caught?.message ?? 'success'}`
            );
        }
    }

    try {

        await client.query('BEGIN');

        const db = await query(
            'SELECT current_database() AS name'
        );

        if (db.name !== 'kilacoin') {
            throw new Error('Unexpected database');
        }

        const user = await query(
            `INSERT INTO users (
                first_name,last_name,email,password_hash,status
             )
             VALUES ('Finance','Test',$1,$2,'INACTIVE')
             RETURNING id`,
            [`${run}@example.invalid`,randomUUID()]
        );

        const u = user.id;

        await client.query(
            `INSERT INTO user_settings (user_id) VALUES ($1)`,
            [u]
        );

        const acc = await query(
            `INSERT INTO accounts (
                user_id,money_type_id,name,opening_balance
             )
             VALUES ($1,1,$2,500000)
             RETURNING id`,
            [u,`Test ${run}`]
        );

        const source = await query(
            `INSERT INTO income_sources (user_id,name)
             VALUES ($1,$2) RETURNING id`,
            [u,`Salary ${run}`]
        );

        const category = await query(
            `INSERT INTO categories (
                user_id,name,category_type
             )
             VALUES ($1,'Transport','EXPENSE')
             RETURNING id`,
            [u]
        );

        const destination = await query(
            `INSERT INTO allocation_destinations (
                user_id,name,destination_type
             )
             VALUES ($1,'Transport','EXPENSE')
             RETURNING id`,
            [u]
        );

        let expected;
        let plan;
        let goal;
        let contact;
        let debt;
        let budget;
        let decision;
        let reconciliation;

        async function balance() {
            const row = await query(
                `SELECT current_balance
                 FROM v_account_balances
                 WHERE user_id=$1 AND account_id=$2`,
                [u,acc.id]
            );

            return Number(row.current_balance);
        }

        await t.test('Create expected income',async () => {
            expected = await planning.createExpected(client,u,{
                income_source_id:source.id,
                expected_amount:'1500000',
                expected_date:'2027-01-31',
                confidence:'CONFIRMED'
            });

            if (expected.status !== 'EXPECTED') {
                throw new Error('Incorrect expected income status');
            }
        });

        await t.test('Create income plan',async () => {
            plan = await planning.createPlan(client,u,{
                name:'January plan',
                cycle_start:'2027-01-01',
                cycle_end:'2027-01-31',
                expected_income_id:expected.id
            });

            if (plan.current_version !== 1) {
                throw new Error('Incorrect plan version');
            }
        });

        await t.test('Reject excessive plan allocation',async () => {
            await reject(() => planning.addPlanAllocation(
                client,u,plan.id,{
                    destination_id:destination.id,
                    planned_amount:'1600000'
                }
            ),409);
        });

        await t.test('Add planned allocation',async () => {
            await planning.addPlanAllocation(client,u,plan.id,{
                destination_id:destination.id,
                planned_amount:'100000',
                priority:1
            });
        });

        await t.test('Finalize income plan',async () => {
            const result = await planning.finalizePlan(
                client,u,plan.id
            );

            if (result.status !== 'AWAITING_INCOME') {
                throw new Error('Finalization failed');
            }
        });

        await t.test('Protect finalized plan',async () => {
            await reject(() => planning.addPlanAllocation(
                client,u,plan.id,{
                    destination_id:destination.id,
                    planned_amount:'1000'
                }
            ),409);
        });

        await t.test('Create plan amendment',async () => {
            const result = await planning.revisePlan(
                client,u,plan.id,{reason:'Revised priorities'}
            );

            if (result.current_version !== 2) {
                throw new Error('Revision failed');
            }
        });

        await t.test('Preserve previous plan versions',async () => {
            const result = await planning.planDetails(
                client,u,plan.id
            );

            if (result.versions.length !== 2) {
                throw new Error('Version history missing');
            }
        });

        await t.test('Planning preserves cash balance',async () => {
            if (await balance() !== 500000) {
                throw new Error('Planning changed account assets');
            }
        });

        await t.test('Create savings goal',async () => {
            goal = await wealth.createGoal(client,u,{
                name:'Emergency fund',
                linked_account_id:acc.id,
                target_amount:'5000000'
            });
        });

        await t.test('Create monthly savings schedule',async () => {
            await wealth.goalSchedule(client,u,goal.id,{
                scheduled_amount:'100000',
                frequency:'MONTHLY',
                next_due_date:'2027-01-31'
            });
        });

        await t.test('Create contact',async () => {
            contact = await wealth.createContact(client,u,{
                name:'Test contact'
            });
        });

        await t.test('Record borrowing',async () => {
            debt = await wealth.createDebt(client,u,{
                contact_id:contact.id,
                account_id:acc.id,
                name:'Test borrowing',
                debt_type:'PAYABLE',
                original_amount:'100000',
                debt_date:new Date().toISOString().slice(0,10)
            },randomUUID());

            if (await balance() !== 600000) {
                throw new Error('Borrowing balance incorrect');
            }
        });

        await t.test('Record partial repayment',async () => {
            await wealth.settleDebt(client,u,debt.id,{
                account_id:acc.id,
                amount:'40000'
            },randomUUID());

            if (await balance() !== 560000) {
                throw new Error('Repayment balance incorrect');
            }
        });

        await t.test('Reject repayment exceeding debt',async () => {
            await reject(() => wealth.settleDebt(
                client,u,debt.id,{
                    account_id:acc.id,
                    amount:'70000'
                },randomUUID()
            ),409);
        });

        await t.test('Verify outstanding debt',async () => {
            const result = await wealth.debts(client,u);

            if (Number(result[0].outstanding_amount) !== 60000) {
                throw new Error('Outstanding debt incorrect');
            }
        });

        await t.test('Create budget',async () => {
            budget = await controls.createBudget(client,u,{
                name:'Monthly budget',
                start_date:'2027-01-01',
                end_date:'2027-01-31'
            });
        });

        await t.test('Add budget spending limit',async () => {
            await controls.addBudgetItem(client,u,budget.id,{
                category_id:category.id,
                allocated_amount:'100000'
            });
        });

        await t.test('Retrieve budget performance',async () => {
            const result = await controls.budgetPerformance(
                client,u,budget.id
            );

            if (Number(result.items[0].remaining_amount) !== 100000) {
                throw new Error('Budget calculation incorrect');
            }
        });

        await t.test('Create financial decision',async () => {
            decision = await controls.createDecision(client,u,{
                title:'Purchase a new phone',
                proposed_amount:'300000',
                reason:'Replacement device'
            });
        });

        await t.test('Protect 48-hour reflection period',async () => {
            await reject(() => controls.decide(
                client,u,decision.id,{
                    decision:'APPROVED',
                    reason:'Immediate approval'
                }
            ),409);
        });

        await t.test('Allow rejecting financial decision',async () => {
            await controls.decide(client,u,decision.id,{
                decision:'REJECTED',
                reason:'Prioritize savings'
            });
        });

        await t.test('Create reconciliation',async () => {
            reconciliation = await controls.reconcile(client,u,{
                account_id:acc.id,
                observed_balance:'550000',
                reason:'Cash count difference'
            });

            if (Number(reconciliation.difference_amount) !== -10000) {
                throw new Error('Reconciliation difference incorrect');
            }
        });

        await t.test('Confirm reconciliation adjustment',async () => {
            await controls.confirmReconciliation(
                client,u,reconciliation.id,randomUUID()
            );

            if (await balance() !== 550000) {
                throw new Error('Reconciliation adjustment failed');
            }
        });

        await t.test('Retrieve financial dashboard',async () => {
            const result = await reports.dashboard(client,u,{});

            if (Number(result.balances[0].total_money) !== 550000) {
                throw new Error('Dashboard balance incorrect');
            }

            console.table(result.balances);
            console.table(result.debts);
            console.table(result.projected);
        });

        await t.test('Update language and financial preferences',async () => {
            const result = await reports.updateSettings(client,u,{
                language:'sw',
                currency:'TZS',
                timezone:'Africa/Dar_es_Salaam',
                financial_cycle_start_day:25
            });

            if (result.language !== 'sw') {
                throw new Error('Settings update failed');
            }
        });

        await t.test('Reject another user plan access',async () => {
            await reject(() => planning.planDetails(
                client,randomUUID(),plan.id
            ),404);
        });

        await t.test('Verify audit logging',async () => {
            const result = await query(
                `SELECT COUNT(*)::int AS total
                 FROM audit_logs WHERE user_id=$1`,
                [u]
            );

            if (result.total < 10) {
                throw new Error('Incomplete audit records');
            }

            console.log('Audit records:',result.total);
        });

    } finally {

        try {
            await client.query('ROLLBACK');
            console.log('Test database transaction rolled back.');
        } finally {
            client.release();
            await pool.end();
        }
    }
});
