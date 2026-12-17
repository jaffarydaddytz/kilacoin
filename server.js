require("dotenv").config({ quiet: true });
const express = require("express"),
  app = express();
const { rateLimit } = require("express-rate-limit");
const { pool, transaction } = require("./src/db");
const { check, month, amount, expense } = require("./src/validation");
if (process.env.VERCEL && !process.env.APP_ORIGIN?.startsWith("https://"))
  throw Error("Set HTTPS APP_ORIGIN");
if (!process.env.APP_ORIGIN) throw Error("Set APP_ORIGIN");
if (process.env.VERCEL) app.set("trust proxy", 1);
app.use(require("helmet")(), express.static(__dirname + "/public"));
app.use(
  "/api",
  require("cookie-parser")(),
  express.json({ limit: "12kb" }),
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET") {
      check(
        req.get("origin") === process.env.APP_ORIGIN &&
          req.is("application/json"),
        "Request origin or content type rejected.",
        403,
      );
      check(req.body && !Array.isArray(req.body));
    }
    next();
  },
  rateLimit({
    windowMs: 60000,
    limit: 180,
    message: { message: "Too many requests. Try again shortly." },
  }),
  require("./src/auth"),
);
app.get("/api/report", async (req, res) => {
  const m = month(req.query.period),
    year = Number(m.slice(0, 4)),
    id = req.user.id;
  const { rows } = await pool.query(
    `SELECT id,description,category,amount,spent::text AS date,notes FROM expenses WHERE owner=$1 AND spent >= $2::date AND spent < $2::date + interval '1 month' ORDER BY spent DESC,created DESC,id`,
    [id, m + "-01"],
  );
  const sums = await pool.query(
    "SELECT extract(month from spent)::int AS m,sum(amount) AS total FROM expenses WHERE owner=$1 AND spent>=make_date($2,1,1) AND spent<make_date($2+1,1,1) GROUP BY 1",
    [id, year],
  );
  const annual = Array(12).fill(0);
  sums.rows.forEach((r) => (annual[r.m - 1] = Number(r.total)));
  const budget = (
    await pool.query(
      "SELECT amount FROM budgets WHERE owner=$1 AND period=$2",
      [id, m],
    )
  ).rows[0];
  res.json({
    annual,
    budget: budget ? Number(budget.amount) : null,
    rows: rows.map((r) => ({ ...r, amount: Number(r.amount) })),
  });
});
app.put("/api/settings", async (req, res) => {
  const { currency, budget, period } = req.body;
  month(period);
  check(["INR", "TZS", "KES", "EUR", "USD"].includes(currency));
  const id = req.user.id;
  await transaction(async (c) => {
    await c.query("UPDATE users SET currency=$1 WHERE id=$2", [currency, id]);
    if (budget === null)
      await c.query("DELETE FROM budgets WHERE owner=$1 AND period=$2", [
        id,
        period,
      ]);
    else
      await c.query(
        "INSERT INTO budgets VALUES ($1,$2,$3) ON CONFLICT(owner,period) DO UPDATE SET amount=excluded.amount",
        [id, period, amount(budget)],
      );
  });
  res.json({ ok: true });
});
app.post("/api/expenses", async (req, res) => {
  const { rows } = await pool.query(
    "INSERT INTO expenses(owner,description,amount,category,spent,notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
    [req.user.id, ...expense(req.body)],
  );
  res.status(201).json(rows[0]);
});
app.all("/api/expenses/:id", async (req, res) => {
  check(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(req.params.id));
  const args = [req.user.id, req.params.id];
  let sql = "DELETE FROM expenses";
  if (req.method === "PUT") {
    sql =
      "UPDATE expenses SET description=$3,amount=$4,category=$5,spent=$6,notes=$7";
    args.push(...expense(req.body));
  } else check(req.method === "DELETE", "Method not allowed.", 405);
  check(
    (await pool.query(sql + " WHERE owner=$1 AND id=$2", args)).rowCount,
    "Expense not found.",
    404,
  );
  res.json({ ok: true });
});
app.use((req, res) => res.status(404).json({ message: "Not found." }));
app.use((e, req, res, next) => {
  if (e.code === "23505")
    return res
      .status(409)
      .json({ message: "Account unavailable. Try signing in." });
  if (!e.status) console.error("Server error", e.code || e.name);
  res
    .status(e.status || 500)
    .json({
      message:
        e.publicMessage ||
        (e.status
          ? "Invalid request."
          : "Unable to complete request. Try again."),
    });
});
if (require.main === module)
  app.listen(process.env.PORT || 5000, () =>
    console.log("KilaCoin running at", process.env.APP_ORIGIN),
  );
module.exports = app;
