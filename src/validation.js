function check(
  condition,
  message = "Check the submitted fields.",
  status = 400,
) {
  if (!condition)
    throw Object.assign(Error(message), { status, publicMessage: message });
}
function field(value, max = 120, min = 1) {
  check(
    typeof value === "string" &&
      value.trim().length >= min &&
      value.trim().length <= max &&
      !value.includes("\0"),
  );
  return value.trim();
}
function amount(n) {
  check(
    typeof n === "number" && n > 0 && /^\d{1,10}(\.\d{1,2})?$/.test(String(n)),
    "Enter a positive amount with up to two decimal places.",
  );
  return n;
}
function month(value) {
  check(
    typeof value === "string" && /^(19|20)\d\d-(0[1-9]|1[012])$/.test(value),
    "Choose a month from 1900 to 2099.",
  );
  return value;
}
function expense(b) {
  const { category, date } = b;
  check(
    ["Rent", "Food", "Bills", "Transport"].includes(category),
    "Choose a valid category.",
  );
  check(
    typeof date === "string" &&
      /^\d{4}-\d\d-\d\d$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date,
    "Choose a valid date.",
  );
  month(date.slice(0, 7));
  return [
    field(b.description),
    amount(b.amount),
    category,
    date,
    field(b.notes ?? "", 500, 0),
  ];
}
function password(p) {
  check(
    typeof p === "string" &&
      [...p].length >= 12 &&
      Buffer.byteLength(p) <= 72 &&
      !p.includes("\0"),
    "Use at least 12 characters and at most 72 bytes.",
  );
  return p;
}
module.exports = { check, field, amount, month, expense, password };
