const router = require("express").Router();
const { pool, transaction } = require("./db");
const { check, field, password, month } = require("./validation");
const jwt = require("jsonwebtoken"),
  bcrypt = require("bcryptjs"),
  crypto = require("node:crypto");
const seed = require("./demo");
const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32)
  throw Error("Set a random JWT_SECRET of at least 32 characters");
const digest = (s) => crypto.createHash("sha256").update(s).digest("hex");
const options = {
  sameSite: "lax",
  httpOnly: true,
  path: "/",
  secure: process.env.APP_ORIGIN.startsWith("https://"),
};
const publicUser = (u) => ({
  name: u.name,
  email: u.email,
  currency: u.currency,
  guest: !!u.expires,
});
const dummy = bcrypt.hashSync(crypto.randomUUID(), 12);
async function limit(req) {
  const key = digest(req.ip + "|" + req.path);
  const { rows } = await pool.query(
    `INSERT INTO attempts VALUES ($1,1,now()+interval '15 minutes')
 ON CONFLICT(key) DO UPDATE SET count=CASE WHEN attempts.expires<now() THEN 1 ELSE attempts.count+1 END,
 expires=CASE WHEN attempts.expires<now() THEN excluded.expires ELSE attempts.expires END RETURNING count`,
    [key],
  );
  check(rows[0].count <= 20, "Please wait before trying again.", 429);
}
router.post(
  ["/auth/register", "/auth/login", "/auth/demo"],
  async (req, res) => {
    await limit(req);
    const b = req.body,
      guest = req.path === "/auth/demo",
      register = req.path === "/auth/register";
    let email, hash, name, period;
    if (guest) period = month(b.period);
    else {
      email = field(b.email, 254).toLowerCase();
      check(
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
        "Enter a valid email address.",
      );
      password(b.password);
      if (register) {
        name = field(b.name, 60);
        hash = await bcrypt.hash(b.password, 12);
      }
    }
    const ttl = guest ? 86400 : 604800;
    const result = await transaction(async (c) => {
      let u;
      if (guest) {
        await c.query("DELETE FROM users WHERE expires<=now()");
        u = (
          await c.query(
            "INSERT INTO users(name,expires) VALUES ('Demo guest',now()+interval '24 hours') RETURNING *",
          )
        ).rows[0];
        await seed(c, u.id, period);
      } else if (register) {
        u = (
          await c.query(
            "INSERT INTO users(name,email,password_hash) VALUES ($1,$2,$3) RETURNING *",
            [name, email, hash],
          )
        ).rows[0];
      } else {
        u = (await c.query("SELECT * FROM users WHERE email=$1", [email]))
          .rows[0];
        const ok = await bcrypt.compare(b.password, u?.password_hash || dummy);
        check(ok && u, "Incorrect email or password.", 401);
        check(
          (
            await c.query(
              "SELECT id FROM users WHERE id=$1 AND password_hash=$2 FOR UPDATE",
              [u.id, u.password_hash],
            )
          ).rowCount,
          "Please sign in again.",
          401,
        );
      }
      await c.query("DELETE FROM sessions WHERE expires<=now() OR digest=$1", [
        digest(req.cookies.kc || ""),
      ]);
      await c.query("DELETE FROM attempts WHERE expires<now()");
      const token = jwt.sign({ sub: u.id }, secret, {
        algorithm: "HS256",
        expiresIn: ttl,
        jwtid: crypto.randomUUID(),
      });
      await c.query(
        "INSERT INTO sessions VALUES($1,$2,now()+$3*interval '1 second')",
        [digest(token), u.id, ttl],
      );
      return { token, user: publicUser(u) };
    });
    res
      .cookie("kc", result.token, { ...options, maxAge: ttl * 1000 })
      .json(result.user);
  },
);
router.post("/auth/logout", async (req, res) => {
  await pool.query("DELETE FROM sessions WHERE digest=$1", [
    digest(req.cookies.kc || ""),
  ]);
  res.clearCookie("kc", options).json({ ok: true });
});
router.use(async (req, res, next) => {
  const token = req.cookies.kc;
  let sub;
  try {
    sub = jwt.verify(token, secret, { algorithms: ["HS256"] }).sub;
  } catch {
    check(false, "Please sign in.", 401);
  }
  const { rows } = await pool.query(
    "SELECT u.* FROM users u JOIN sessions s ON u.id=s.owner WHERE s.digest=$1 AND u.id=$2 AND s.expires>now() AND (u.expires IS NULL OR u.expires>now())",
    [digest(token), sub],
  );
  check(rows.length, "Session ended. Please sign in.", 401);
  req.user = rows[0];
  next();
});
router.get("/me", (req, res) => res.json(publicUser(req.user)));
router.post("/demo/reset", async (req, res) => {
  check(req.user.expires, "Guest access only.", 403);
  await transaction(async (c) => {
    await c.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [req.user.id]);
    await seed(c, req.user.id, month(req.body.period));
  });
  res.json({ ok: true });
});
router.patch("/profile", async (req, res) => {
  check(!req.user.expires, "Create an account first.", 403);
  const { rows } = await pool.query(
    "UPDATE users SET name=$1 WHERE id=$2 RETURNING *",
    [field(req.body.name, 60), req.user.id],
  );
  res.json(publicUser(rows[0]));
});
router.patch("/auth/change-password", async (req, res) => {
  check(!req.user.expires, "Create an account first.", 403);
  await limit(req);
  const current = password(req.body.current),
    next = password(req.body.password);
  check(
    await bcrypt.compare(current, req.user.password_hash),
    "Current password is incorrect.",
  );
  check(next !== current, "Choose a different password.");
  const hash = await bcrypt.hash(next, 12);
  await transaction(async (c) => {
    check(
      (
        await c.query(
          "UPDATE users SET password_hash=$1 WHERE id=$2 AND password_hash=$3",
          [hash, req.user.id, req.user.password_hash],
        )
      ).rowCount,
      "Please sign in again.",
      401,
    );
    await c.query("DELETE FROM sessions WHERE owner=$1", [req.user.id]);
  });
  res.clearCookie("kc", options).json({ ok: true });
});
module.exports = router;
