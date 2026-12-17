require("dotenv").config({ quiet: true });
if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL");
const db = new (require("pg").Client)({
  connectionString: process.env.DATABASE_URL,
});
db.connect()
  .then(() =>
    db.query(
      require("node:fs").readFileSync(__dirname + "/schema.sql", "utf8"),
    ),
  )
  .then(() => console.log("Schema ready"))
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
