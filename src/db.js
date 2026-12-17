const { Pool } = require("pg");
if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 4,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 8000,
});
pool.on("error", (e) => console.error("Postgres connection error", e.code));
async function transaction(work) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const data = await work(c);
    await c.query("COMMIT");
    return data;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
module.exports = { pool, transaction };
