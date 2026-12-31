import { Router } from 'express';

import { authenticate } from '../../middleware/auth.middleware.js';

import {
    successResponse,
    errorResponse
} from '../../utils/response.js';

import { transaction,uuid,rows,one } from './finance.core.js';

import * as planning from './planning.service.js';
import * as wealth from './wealth.service.js';
import * as controls from './controls.service.js';
import * as reports from './reports.service.js';

const router = Router();

function register(method,path,operation,status = 200) {

    router[method](path,authenticate,async (req,res) => {

        try {

            const result = await transaction(client =>
                operation(client,req.user.id,req)
            );

            return successResponse(
                res,'Request completed successfully',result,status
            );

        } catch (error) {

            if ([400,404,409].includes(error.statusCode)) {
                return errorResponse(
                    res,error.message,error.statusCode
                );
            }

            console.error(
                'Finance operation failed:',
                method,path,error.message
            );

            return errorResponse(
                res,'Financial operation failed',500
            );
        }
    });
}

// EXPECTED_INCOME_FALLBACK

register('post','/expected-incomes/:id/receipts',
    (c,u,r) => planning.linkReceipt(c,u,r.params.id,r.body));

register('post','/income-plans',
    (c,u,r) => planning.createPlan(c,u,r.body),201);

register('get','/income-plans',
    (c,u) => planning.plans(c,u));

register('get','/income-plans/:id',
    (c,u,r) => planning.planDetails(c,u,r.params.id));

register('post','/income-plans/:id/allocations',
    (c,u,r) => planning.addPlanAllocation(
        c,u,r.params.id,r.body
    ),201);

register('delete','/income-plans/:id/allocations/:allocationId',
    (c,u,r) => planning.removePlanAllocation(
        c,u,r.params.id,r.params.allocationId
    ));

register('patch','/income-plans/:id/finalize',
    (c,u,r) => planning.finalizePlan(c,u,r.params.id));

register('post','/income-plans/:id/revisions',
    (c,u,r) => planning.revisePlan(c,u,r.params.id,r.body),201);

register('post','/income-plans/:id/execute',
    (c,u,r) => planning.executePlan(c,u,r.params.id,r.body));

register('post','/goals',
    (c,u,r) => wealth.createGoal(c,u,r.body),201);

register('get','/goals',
    (c,u) => wealth.goals(c,u));

register('post','/goals/:id/events',
    (c,u,r) => wealth.goalEvent(c,u,r.params.id,r.body),201);

register('get','/goals/:id/events',
    (c,u,r) => rows(c,
        `SELECT * FROM goal_events
         WHERE user_id=$1 AND goal_id=$2
         ORDER BY event_date DESC,created_at DESC`,
        [u,uuid(r.params.id)]
    ));

register('post','/goals/:id/schedules',
    (c,u,r) => wealth.goalSchedule(c,u,r.params.id,r.body),201);

register('get','/goals/:id/schedules',
    (c,u,r) => rows(c,
        `SELECT * FROM goal_schedules
         WHERE user_id=$1 AND goal_id=$2
         ORDER BY next_due_date`,
        [u,uuid(r.params.id)]
    ));

register('post','/contacts',
    (c,u,r) => wealth.createContact(c,u,r.body),201);

register('get','/contacts',
    (c,u) => wealth.contacts(c,u));

register('post','/debts',
    (c,u,r) => wealth.createDebt(
        c,u,r.body,r.get('Idempotency-Key')
    ),201);

register('get','/debts',
    (c,u) => wealth.debts(c,u));

register('post','/debts/:id/payments',
    (c,u,r) => wealth.settleDebt(
        c,u,r.params.id,r.body,r.get('Idempotency-Key')
    ),201);

register('get','/debts/:id/history',
    (c,u,r) => rows(c,
        `SELECT * FROM debt_events
         WHERE user_id=$1 AND debt_id=$2
         ORDER BY event_date DESC,created_at DESC`,
        [u,uuid(r.params.id)]
    ));

register('post','/budgets',
    (c,u,r) => controls.createBudget(c,u,r.body),201);

register('get','/budgets',
    (c,u) => controls.budgets(c,u));

register('post','/budgets/:id/items',
    (c,u,r) => controls.addBudgetItem(c,u,r.params.id,r.body),201);

register('get','/budgets/:id/performance',
    (c,u,r) => controls.budgetPerformance(c,u,r.params.id));

register('post','/financial-decisions',
    (c,u,r) => controls.createDecision(c,u,r.body),201);

register('get','/financial-decisions',
    (c,u) => controls.decisions(c,u));

register('patch','/financial-decisions/:id/decide',
    (c,u,r) => controls.decide(c,u,r.params.id,r.body));

register('post','/financial-decisions/:id/execute',
    (c,u,r) => controls.executeDecision(c,u,r.params.id,r.body));

register('post','/reconciliations',
    (c,u,r) => controls.reconcile(c,u,r.body),201);

register('get','/reconciliations',
    (c,u) => controls.reconciliations(c,u));

register('patch','/reconciliations/:id/confirm',
    (c,u,r) => controls.confirmReconciliation(
        c,u,r.params.id,r.get('Idempotency-Key')
    ));

register('patch','/reconciliations/:id/cancel',
    (c,u,r) => controls.cancelReconciliation(c,u,r.params.id));

register('get','/reports/cash-flow',
    (c,u,r) => reports.cashFlow(c,u,r.query));

register('get','/reports/spending',
    (c,u,r) => reports.spending(c,u,r.query));

register('get','/dashboard',
    (c,u,r) => reports.dashboard(c,u,r.query));

register('get','/preferences',
    (c,u) => reports.settings(c,u));

register('patch','/preferences',
    (c,u,r) => reports.updateSettings(c,u,r.body));

export default router;
