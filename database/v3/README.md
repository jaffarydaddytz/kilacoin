# KilaCoin Database V3 — Review Candidate

This package consolidates the supplied V1 schema and V2 schema with the KilaCoin Master System and Product Documentation (25 December 2026).

## Files

- `schema.sql` — core PostgreSQL 18 tables, constraints and indexes.
- `seed.sql` — default money types and global account purposes.
- `views.sql` — reporting views for account balances, expected income, goals, debts, budgets, envelopes and plan execution.
- `queries.sql` — parameterized reference queries for common API reads.
- `indexes.sql` — reserved for separately reviewed performance-only indexes; core indexes are currently in `schema.sql`.
- `security.sql` — optional row-level security policies. Apply only after the API sets `app.user_id` transaction-locally on every authenticated request.

## Financial integrity model

1. `transaction_entries` is the only source of actual account balance movements.
2. Income plans, payday allocations, budget allocations, envelope reservations and goal events are not additional account movements.
3. A transfer must be written atomically with equal and opposite signed entries across its source and destination accounts. The API service must enforce this before commit.
4. Income and expense entries use positive and negative signed account movements respectively.
5. Goal progress is derived from linked actual goal events; it is not added to account balances.
6. Debt balances are derived from the original principal and debt events. Debt repayments must also be represented by a transaction and linked debt event.
7. `idempotency_key` is unique per user when supplied.
8. Finalized plan versions should be immutable at the service layer; edits create a new version with a reason.
9. Financial transaction corrections should use reversal transactions and compensating entries, not mutation or deletion of posted ledger entries.
10. The database does not move money, connect to banks, or execute transfers. It records user-entered financial activity.

## Important implementation requirements not expressible by simple row checks

The backend transaction service must validate:

- Transfer has exactly two account entries, one negative and one positive, with a net sum of zero and matching currency.
- Income has positive account movement; expense has negative account movement.
- Posted transactions have at least one valid account entry.
- Sum of plan allocations does not exceed the planned/expected income amount.
- Sum of payday allocations does not exceed the corresponding received amount.
- Income receipt transaction type is `INCOME` and the receiving account has a matching positive ledger entry.
- Budget performance counts only posted expense transactions and links each transaction once per budget item.
- Goal events reference a posted transaction and are not counted twice.
- Debt repayment/recovery events match the relevant transaction type and currency.
- Reconciliation adjustments are separately recorded transactions; confirming a reconciliation must not overwrite account balances.
- Reflection approval is blocked until `reflection_ends_at`; expiry alone never approves a decision.
- Cross-user ownership is checked for every parent and child resource. Use a non-owner database role for application runtime and apply `security.sql` only after implementing the transaction-local tenant context described below.

## Validation and deployment

Do not run this package against the production/public schema yet. First create a temporary schema in the intended Neon database, apply `schema.sql`, `seed.sql`, `views.sql`, then `security.sql` in a temporary schema, inspect all tables/constraints/indexes/views/policies, run integrity tests, and drop the temporary schema. Only after review should the same scripts be applied to the empty `public` schema.

`schema.sql`, `seed.sql` and `security.sql` contain explicit transaction boundaries. When executing through `node-postgres`, use a simple-query execution path for each whole file or split SQL statements with a parser that correctly handles quoted strings and comments. Do not use `String.split(';')` if future scripts introduce function bodies or semicolons inside quoted values.

## Review status

This is a consolidated review candidate, not a claim of successful Neon execution. In particular, cross-row financial invariants listed above require backend service transactions and integration tests. The original V1/V2 schemas should be retained in the project archive until this candidate is approved.

## Row-level security integration

When `security.sql` is enabled, every authenticated API operation must run on one checked-out PostgreSQL connection inside a transaction, set the tenant context with `SELECT set_config('app.user_id', $1, true)`, and perform all reads/writes before commit. The third argument `true` makes the setting transaction-local so it does not leak through the connection pool. The API database role must not own the tables and must not have `BYPASSRLS`. Registration needs a dedicated flow because a user row does not exist yet; generate the UUID first and set that UUID as the transaction-local context before inserting. Test with two non-owner users and verify that neither can read or mutate the other's rows.

## Local project installation

Copy the contents of this package into a new `database/v3/` folder in the KilaCoin repository. Do not overwrite the current `database/schema.sql`, `database/schema_v2.sql`, `.env`, or any backup/checkpoint files. From the repository root, run `node .\database\v3\validate-neon.mjs`. The script reads the existing root `.env`, creates a uniquely named temporary schema, applies V3 schema/seed/views/RLS, checks object counts and view compilation, then drops only that temporary schema. It does not alter `public`.
