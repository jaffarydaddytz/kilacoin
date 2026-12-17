BEGIN;
CREATE TABLE IF NOT EXISTS users(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL,
 email text UNIQUE,
 password_hash text,
 currency text NOT NULL DEFAULT 'INR' CHECK(currency IN ('INR','TZS','USD','EUR','KES')),
 expires timestamptz,
 CHECK ((email IS NULL AND password_hash IS NULL AND expires IS NOT NULL)
 OR (email IS NOT NULL AND password_hash IS NOT NULL AND expires IS NULL))
);
CREATE TABLE IF NOT EXISTS sessions(
 digest text PRIMARY KEY,
 owner uuid REFERENCES users ON DELETE CASCADE NOT NULL,
 expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS session_owner ON sessions(owner);
CREATE TABLE IF NOT EXISTS expenses(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner uuid REFERENCES users ON DELETE CASCADE NOT NULL,
 description text NOT NULL,
 amount numeric(12,2) NOT NULL CHECK(amount>0),
 category text NOT NULL CHECK(category IN ('Rent','Food','Bills','Transport')),
 spent date NOT NULL,
 notes text NOT NULL DEFAULT '',
 created timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expense_period ON expenses(owner,spent DESC);
CREATE TABLE IF NOT EXISTS budgets(
 owner uuid REFERENCES users ON DELETE CASCADE,
 period text NOT NULL,
 amount numeric(12,2) NOT NULL CHECK(amount>0),
 PRIMARY KEY(owner,period)
);
CREATE TABLE IF NOT EXISTS attempts(
 key text PRIMARY KEY, count int NOT NULL, expires timestamptz NOT NULL
);
COMMIT;
