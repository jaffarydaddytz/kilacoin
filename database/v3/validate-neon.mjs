import 'dotenv/config';
import pg from 'pg';
import fs from 'node:fs';

const { Client } = pg;
const client = new Client({ connectionString: process.env.DATABASE_URL });
const schema = `kilacoin_v3_validation_${Date.now()}`;
let schemaCreated = false;
let transactionOpen = false;

function splitStatements(filePath) {
  const sql = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  // These reviewed scripts contain no procedural dollar-quoted blocks and no
  // semicolons inside string literals. Remove SQL line comments, then split.
  return sql
    .replace(/--[^\r\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function executeFile(filePath) {
  const statements = splitStatements(filePath);
  for (let i = 0; i < statements.length; i += 1) {
    const statement = statements[i];
    try {
      await client.query(statement);
      if (/^BEGIN\s*$/i.test(statement)) transactionOpen = true;
      if (/^COMMIT\s*$/i.test(statement)) transactionOpen = false;
    } catch (error) {
      console.error(`\nFAILED: ${filePath}, statement ${i + 1}/${statements.length}`);
      console.error(error.message);
      console.error(statement);
      throw error;
    }
  }
  return statements.length;
}

try {
  await client.connect();
  const identity = await client.query(
    'SELECT current_database() AS database, current_user AS db_user, version() AS version'
  );
  console.log('Connected:', identity.rows[0].database);
  console.log('Role:', identity.rows[0].db_user);
  console.log('PostgreSQL:', identity.rows[0].version.split(' ').slice(0, 2).join(' '));

  await client.query(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;
  await client.query(`SET search_path TO "${schema}", public`);

  const schemaCount = await executeFile('./database/v3/schema.sql');
  const seedCount = await executeFile('./database/v3/seed.sql');
  const viewCount = await executeFile('./database/v3/views.sql');
  const securityCount = await executeFile('./database/v3/security.sql');

  const tables = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM information_schema.tables
    WHERE table_schema=$1 AND table_type='BASE TABLE'
  `, [schema]);
  const views = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM information_schema.views
    WHERE table_schema=$1
  `, [schema]);
  const constraints = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM information_schema.table_constraints
    WHERE constraint_schema=$1
  `, [schema]);
  const indexes = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM pg_indexes WHERE schemaname=$1
  `, [schema]);
  const moneyTypes = await client.query(
    `SELECT code FROM money_types ORDER BY id`
  );
  const purposes = await client.query(
    `SELECT code FROM account_purposes WHERE user_id IS NULL ORDER BY code`
  );

  console.log('\n===== TEMPORARY SCHEMA VALIDATION =====');
  console.log('Schema statements:', schemaCount);
  console.log('Seed statements:', seedCount);
  console.log('View statements:', viewCount);
  console.log('Security statements:', securityCount);
  console.log('Tables:', tables.rows[0].count);
  console.log('Views:', views.rows[0].count);
  console.log('Constraints:', constraints.rows[0].count);
  console.log('Indexes:', indexes.rows[0].count);
  console.log('Money types:', moneyTypes.rows.map((row) => row.code).join(', '));
  console.log('Global account purposes:', purposes.rows.map((row) => row.code).join(', '));

  if (tables.rows[0].count !== 35) throw new Error(`Expected 35 tables; found ${tables.rows[0].count}`);
  if (views.rows[0].count !== 7) throw new Error(`Expected 7 views; found ${views.rows[0].count}`);
  if (moneyTypes.rows.length !== 3) throw new Error('Expected 3 default money types.');
  if (purposes.rows.length !== 5) throw new Error('Expected 5 global account purposes.');

  // Smoke-test all reporting views without reading or changing public data.
  for (const view of [
    'v_account_balances',
    'v_expected_income_progress',
    'v_goal_progress',
    'v_debt_balances',
    'v_budget_performance',
    'v_envelope_balances',
    'v_income_plan_execution',
  ]) {
    await client.query(`SELECT * FROM ${view} LIMIT 0`);
  }

  console.log('\nSCHEMA + SEED + VIEWS + RLS DDL: PASS');
  console.log('Validation schema will now be removed.');
} catch (error) {
  console.error('\nVALIDATION FAILED:', error.message);
  process.exitCode = 1;
} finally {
  if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
  await client.query('SET search_path TO public').catch(() => {});
  if (schemaCreated) {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      .catch((error) => console.error('Cleanup failed:', error.message));
  }
  await client.end().catch(() => {});
}
