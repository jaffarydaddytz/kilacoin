-- Optional row-level security layer. Apply only after the API sets app.user_id
-- transaction-locally for every authenticated request. The database role used
-- by the API must not have BYPASSRLS.

BEGIN;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_tenant_isolation ON users USING (id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY user_sessions_tenant_isolation ON user_sessions USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_reset_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY password_reset_tokens_tenant_isolation ON password_reset_tokens USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE email_verification_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_verification_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY email_verification_tokens_tenant_isolation ON email_verification_tokens USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY user_settings_tenant_isolation ON user_settings USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY accounts_tenant_isolation ON accounts USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories FORCE ROW LEVEL SECURITY;
CREATE POLICY categories_tenant_isolation ON categories USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY contacts_tenant_isolation ON contacts USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE income_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY income_sources_tenant_isolation ON income_sources USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE expected_incomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE expected_incomes FORCE ROW LEVEL SECURITY;
CREATE POLICY expected_incomes_tenant_isolation ON expected_incomes USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions FORCE ROW LEVEL SECURITY;
CREATE POLICY transactions_tenant_isolation ON transactions USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE transaction_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY transaction_entries_tenant_isolation ON transaction_entries USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE income_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY income_receipts_tenant_isolation ON income_receipts USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE income_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY income_plans_tenant_isolation ON income_plans USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE income_plan_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_plan_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY income_plan_versions_tenant_isolation ON income_plan_versions USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE money_binders ENABLE ROW LEVEL SECURITY;
ALTER TABLE money_binders FORCE ROW LEVEL SECURITY;
CREATE POLICY money_binders_tenant_isolation ON money_binders USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE envelopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE envelopes FORCE ROW LEVEL SECURITY;
CREATE POLICY envelopes_tenant_isolation ON envelopes USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE debts FORCE ROW LEVEL SECURITY;
CREATE POLICY debts_tenant_isolation ON debts USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE allocation_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE allocation_destinations FORCE ROW LEVEL SECURITY;
CREATE POLICY allocation_destinations_tenant_isolation ON allocation_destinations USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE income_plan_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_plan_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY income_plan_allocations_tenant_isolation ON income_plan_allocations USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE budgets FORCE ROW LEVEL SECURITY;
CREATE POLICY budgets_tenant_isolation ON budgets USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE budget_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_items FORCE ROW LEVEL SECURITY;
CREATE POLICY budget_items_tenant_isolation ON budget_items USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE payday_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE payday_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY payday_allocations_tenant_isolation ON payday_allocations USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE envelope_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE envelope_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY envelope_allocations_tenant_isolation ON envelope_allocations USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE transaction_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY transaction_allocations_tenant_isolation ON transaction_allocations USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE goals FORCE ROW LEVEL SECURITY;
CREATE POLICY goals_tenant_isolation ON goals USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE goal_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY goal_schedules_tenant_isolation ON goal_schedules USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE goal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_events FORCE ROW LEVEL SECURITY;
CREATE POLICY goal_events_tenant_isolation ON goal_events USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE financial_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY financial_decisions_tenant_isolation ON financial_decisions USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE debt_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE debt_events FORCE ROW LEVEL SECURITY;
CREATE POLICY debt_events_tenant_isolation ON debt_events USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE reconciliations FORCE ROW LEVEL SECURITY;
CREATE POLICY reconciliations_tenant_isolation ON reconciliations USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY notifications_tenant_isolation ON notifications USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE account_purposes ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_purposes FORCE ROW LEVEL SECURITY;
CREATE POLICY account_purposes_read ON account_purposes FOR SELECT USING (user_id IS NULL OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
CREATE POLICY account_purposes_write ON account_purposes FOR ALL USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

COMMIT;
