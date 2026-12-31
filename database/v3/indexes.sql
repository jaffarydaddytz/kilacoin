-- Supplemental indexes are already created alongside their tables in schema.sql.
-- This file is intentionally retained as a deployment checklist placeholder so
-- future performance-only indexes can be reviewed independently.

-- Prevent duplicate account names belonging to the same user
CREATE UNIQUE INDEX IF NOT EXISTS uq_accounts_user_name
    ON accounts (user_id, LOWER(TRIM(name)));
