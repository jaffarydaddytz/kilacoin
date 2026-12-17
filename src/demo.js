// Seed a rolling twelve months. All amounts belong to the current guest only.
module.exports = async function seed(c, id, period) {
  const [year, month] = period.split("-").map(Number);
  const rows = [],
    months = [];
  for (let i = 0; i < 12; i++) {
    const m = new Date(Date.UTC(year, month - 1 - i, 1))
      .toISOString()
      .slice(0, 7);
    months.push(m);
    const items = [
      ["Apartment rent", 15000, "Rent"],
      ["Internet", 800, "Bills"],
      ["Weekly groceries", 2400, "Food"],
      ["Taxi", 1200, "Transport"],
      ["Electricity", 2450, "Bills"],
      ["Restaurant", 1800, "Food"],
      ["Bus pass", 1300, "Transport"],
      ["Water", 2000, "Bills"],
      ["Market", 2750, "Food"],
      ["Train tickets", 1000, "Transport"],
      ["Metro recharge", 500, "Transport"],
      ["Groceries", 1250, "Food"],
    ];
    items.forEach(([description, amount, category], j) =>
      rows.push({
        description,
        category,
        amount: i ? Math.round(amount * (0.67 + ((i * 7) % 13) / 20)) : amount,
        spent:
          m +
          "-" +
          String([1, 2, 4, 5, 6, 8, 10, 11, 13, 14, 16, 18][j]).padStart(
            2,
            "0",
          ),
      }),
    );
  }
  await c.query("DELETE FROM expenses WHERE owner=$1", [id]);
  await c.query("DELETE FROM budgets WHERE owner=$1", [id]);
  await c.query("UPDATE users SET currency='INR' WHERE id=$1", [id]);
  await c.query("INSERT INTO budgets SELECT $1,unnest($2::text[]),50000", [
    id,
    months,
  ]);
  await c.query(
    "INSERT INTO expenses(owner,description,category,amount,spent) SELECT $1,description,category,amount,spent FROM jsonb_to_recordset($2::jsonb) AS x(description text,category text,amount numeric,spent date)",
    [id, JSON.stringify(rows)],
  );
};
