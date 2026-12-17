const $ = (s) => document.querySelector(s),
  root = $("#app"),
  modal = $("#modal");
const iso = () => {
  let d = new Date();
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
const today = () => iso().slice(0, 7);
const cats = ["Rent", "Food", "Bills", "Transport"],
  colors = ["#078450", "#eea429", "#9460de", "#4285ed"],
  icons = ["house", "shopping-cart", "zap", "train-front"];
let user,
  period = today(),
  data,
  page = 1,
  charts = [],
  version = 0,
  timer,
  editing,
  warningVersion = 0;
const esc = (x) =>
  String(x ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const icon = (n) => `<i data-lucide="${n}"></i>`;
const logo = `<a class="logo" href="#home">Kila<span>Coin</span></a>`;
const money = (n) =>
  new Intl.NumberFormat(user?.currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency: user?.currency || "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
const cents = (n) => Math.round(n * 100);
const sum = (rows) => rows.reduce((a, x) => a + cents(x.amount), 0) / 100;
const view = () => location.hash.slice(1) || "home";
const go = (s) => (view() === s ? render() : (location.hash = s));
function toast(msg) {
  clearTimeout(timer);
  $("#toast").textContent = msg;
  $("#toast").hidden = false;
  timer = setTimeout(() => ($("#toast").hidden = true), 4000);
}
async function api(url, method = "GET", body) {
  const r = await fetch("/api/" + url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok) {
    if (r.status === 401 && user) {
      user = null;
      data = null;
      go("login");
    }
    throw Error(result.message);
  }
  return result;
}
const button = (label, action, style = "primary") =>
  `<button type="button" class="${style}" data-action="${action}">${label}</button>`;
const demo = () => button("Try demo " + icon("arrow-right"), "demo");
const add = () => button(icon("plus") + " Add expense", "add");
const link = (page, label, style = "") =>
  `<a class="${style}" href="#${page}">${label}</a>`;
function landing() {
  return `<div class="landing"><header><div class="wrap row">${logo}<div class="tools">${button("How it works", "help", "text how")}${user ? link("dashboard", "Dashboard", "primary") : link("login", "Sign in") + link("register", "Create account", "primary")}</div></div></header>
 <main class="wrap"><section class="hero"><div><h1>Every coin<br><span>counts.</span></h1><p>Record expenses, check your budget and see where your money goes each month.</p>
 <div class="tools">${user ? link("dashboard", "Open dashboard", "primary") : demo() + link("register", "Create account", "btn")}</div><small>${user ? "Signed in as " + esc(user.name) : "Explore sample data without signing up."}</small></div>
 <div class="preview card"><div class="row"><h2>Monthly overview</h2><small>December 2026</small></div><div class="mini">${["Budget", "Spent", "Remaining"].map((x, i) => `<div>${x}<b>₹${["50,000", "32,450", "17,550"][i]}</b></div>`).join("")}</div><div class="plot"><canvas id="preview"></canvas></div>
 <div class="sample">${badge("Food")} Groceries <b>₹1,250</b></div><div class="sample">${badge("Transport")} Metro recharge <b>₹500</b></div></div></section>
 <section id="guide"><h2>How to use KilaCoin</h2><div class="steps">${[
   ["plus", "Add an expense", "Enter an amount, choose a category and save."],
   [
     "wallet",
     "Check your budget",
     "Set a monthly limit in Settings and see how much is left.",
   ],
   [
     "chart-column",
     "Review your report",
     "Compare months and see spending by category.",
   ],
 ]
   .map(
     ([ic, t, p], i) =>
       `<article><div class="tile">${icon(ic)}</div><div><h3>${i + 1}. ${t}</h3><p>${p}</p></div></article>`,
   )
   .join("")}</div></section>
 <footer>KilaCoin by Plotbase Technologies</footer></main></div>`;
}
function field(label, name, type = "text", value = "", attrs = "required") {
  return `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
}
const pass = (label, name = "password", auto = "new-password") =>
  field(
    label,
    name,
    "password",
    "",
    'required minlength="12" autocomplete="' + auto + '"',
  );
const submit = (label) => `<button class="primary">${label}</button>`;
const errorBox = '<div role="alert" class="error"></div>';
function auth(register) {
  return `<main class="auth"><div class="card">${logo}<h1>${register ? "Create account" : "Sign in"}</h1>
 <form id="${register ? "register" : "login"}">${register ? field("Full name", "name", "text", "", 'required maxlength="60" autocomplete="name"') : ""}${field("Email address", "email", "email", "", 'required autocomplete="email" maxlength="254"')}${pass("Password", "password", register ? "new-password" : "current-password")}${register ? "<small>Use at least 12 characters, up to 72 bytes.</small>" + pass("Confirm password", "confirm") : ""}${errorBox}${submit(register ? "Create account" : "Sign in")}</form>
 <p>${register ? "Already registered? " + link("login", "Sign in") : "New to KilaCoin? " + link("register", "Create account")}</p>${demo()}</div></main>`;
}
const nav = ["dashboard", "expenses", "reports", "settings"];
const title = (x) => x[0].toUpperCase() + x.slice(1);
function shell(v) {
  return `<header><div class="wrap row">${logo}<nav>${nav.map((n, i) => link(n, icon(["layout-dashboard", "receipt-text", "chart-column", "settings"][i]) + title(n), n === v ? "active" : "")).join("")}</nav><div class="tools">${link(user.guest ? "settings" : "profile", '<span class="avatar">' + esc(user.name[0].toUpperCase()) + '</span><span class="username">' + esc(user.name) + "</span>", "person")}<button class="text" data-action="logout" aria-label="Sign out" title="Sign out">${icon("log-out")}</button></div></div></header><main class="wrap content" id="content"></main>`;
}
function badge(cat) {
  let i = cats.indexOf(cat);
  return `<span class="badge c${i}" aria-label="${cat}" role="img">${icon(icons[i])}</span>`;
}
function list(rows, actions = true) {
  if (!rows.length)
    return '<p class="empty">No matching expenses. Try another month or add an expense.</p>';
  return `<table><thead><tr><th>Description</th><th>Category</th><th>Date</th><th>Amount</th>${actions ? "<th></th>" : ""}</tr></thead><tbody>${rows.map((r) => `<tr><td><div class="desc">${badge(r.category)}<div>${esc(r.description)}<small>${esc(r.notes)}</small></div></div></td><td><span class="pill c${cats.indexOf(r.category)}">${r.category}</span></td><td>${new Date(r.date + "T12:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</td><td><b>${money(r.amount)}</b></td>${actions ? `<td><div class="actions">${["edit", "delete"].map((n) => `<button class="text" aria-label="${title(n)} ${esc(r.description)}" data-action="${n}" data-id="${r.id}">${icon(n === "edit" ? "pencil" : "trash-2")}</button>`).join("")}</div></td>` : ""}</tr>`).join("")}</tbody></table>`;
}
const monthInput = () =>
  `<input type="month" aria-label="Report month" id="month" min="1900-01" max="2099-12" value="${period}">`;
const card = (name, value, ic, style = "") =>
  `<div class="card stat ${style}"><div class="row">${name}${icon(ic)}</div><strong>${value}</strong></div>`;
function summary() {
  const total = sum(data.rows),
    b = data.budget,
    left = (cents(b) - cents(total)) / 100,
    ratio = b ? total / b : 0;
  const over = b && left < 0;
  const status = over
    ? "Monthly budget exceeded by " + money(-left)
    : ratio === 1
      ? "Budget reached"
      : ratio >= 0.8
        ? "Approaching your limit"
        : "Within budget";
  return `<section class="stats">${card("Monthly budget", b ? money(b) : "Unset", "calendar") + card("Total spent", money(total), "coins") + card(over ? "Over budget" : "Remaining", b ? money(Math.abs(left)) : "—", "wallet", over ? "danger" : "") + card("Transactions", data.rows.length, "arrow-right-left")}</section>
 <div class="budget ${over ? "danger" : ratio >= 0.8 ? "warning" : ""}">${b ? `<b>${status}</b><progress max="1" value="${Math.min(1, ratio)}"></progress><span>${Number((ratio * 100).toFixed(2))}% used</span>` : "No budget for this month."}${link("settings", b ? "Adjust budget" : "Set budget")}</div>`;
}
function breakdown() {
  return `<section class="card"><h2>Spending by category</h2><div class="breakdown"><div class="ring"><canvas id="donut"></canvas><strong>${money(sum(data.rows))}</strong></div><div class="legend">${cats.map((c, i) => `<div class="row"><span><i class="dot c${i}"></i>${c}</span><b>${money(sum(data.rows.filter((x) => x.category === c)))}</b></div>`).join("")}</div></div></section>`;
}
function screen(v) {
  const heading = `<div class="row heading"><h1>${v === "password" ? "Change password" : title(v)}</h1><div class="tools">${nav.includes(v) ? monthInput() : ""}${v === "dashboard" || v === "expenses" ? add() : v === "reports" ? button(icon("download") + " Export CSV", "csv") : ""}</div></div>`;
  if (v === "dashboard")
    return (
      heading +
      summary() +
      `<div class="graphs"><section class="card"><h2>Monthly spending · ${period.slice(0, 4)}</h2><div class="plot"><canvas id="annual"></canvas></div></section>${breakdown()}</div><section class="card"><div class="row"><h2>Recent expenses</h2>${link("expenses", "View all →")}</div>${list(data.rows.slice(0, 5))}</section>`
    );
  if (v === "expenses")
    return (
      heading +
      `<section class="card"><div class="tools"><input type="search" id="search" placeholder="Search expenses…" aria-label="Search expenses"><select id="category" aria-label="Filter category"><option value="">All categories</option>${cats.map((c) => "<option>" + c + "</option>").join("")}</select></div><div id="results"></div></section>`
    );
  if (v === "reports")
    return (
      heading +
      `<div class="graphs"><div class="card"><h2>Monthly report</h2><h1>${money(sum(data.rows))}</h1><p>${data.rows.length} transactions</p><p>Budget · ${data.budget ? money(data.budget) : "Unset"}</p></div>${breakdown()}</div><section class="card"><h2>Transactions</h2>${list(data.rows, false)}</section>`
    );
  if (v === "settings")
    return (
      heading +
      `<section class="card narrow"><form id="settings">${field("Monthly budget · " + period, "budget", "number", data.budget, 'min=".01" step=".01" max="9999999999.99" placeholder="No limit"')}<small>Leave blank to remove this month’s budget.</small><label>Display currency<select name="currency">${["INR", "TZS", "USD", "EUR", "KES"].map((c) => `<option ${user.currency === c ? "selected" : ""}>${c}</option>`).join("")}</select></label><small>Applies to all months. Amounts are not converted.</small>${errorBox}${submit("Save changes")}</form><hr>${user.guest ? "<p>Temporary demo · 24 hours from creation. Use sample data only.</p>" + button("Reset demo data", "reset", "") + " " + link("register", "Create account", "btn") : link("profile", "Manage profile →")}</section>`
    );
  if (v === "profile")
    return (
      heading +
      `<section class="card narrow"><p>${esc(user.email)}</p><form id="profile">${field("Full name", "name", "text", user.name, 'required maxlength="60"')}${errorBox}${submit("Save changes")}</form><hr>${link("password", "Change password →")}</section>`
    );
  return (
    heading +
    `<section class="card narrow"><form id="password">${pass("Current password", "current", "current-password") + pass("New password") + pass("Confirm password", "confirm")}<small>Use 12 or more characters, up to 72 bytes. All sessions will be signed out.</small>${errorBox}${submit("Change password")}</form></section>`
  );
}
function chart(id, values, index) {
  const labels = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  charts.push(
    new Chart($(id), {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: labels.map((_, i) =>
              i === index ? "#007045" : "#97e2ba",
            ),
            borderRadius: 5,
          },
        ],
      },
      options: {
        animation: false,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (x) => money(x.raw) } },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { maxRotation: 0, autoSkip: false, font: { size: 10 } },
          },
          y: {
            beginAtZero: true,
            ticks: {
              callback: (n) =>
                new Intl.NumberFormat("en", { notation: "compact" }).format(n),
            },
          },
        },
      },
    }),
  );
}
function results() {
  const q = $("#search").value.toLowerCase(),
    cat = $("#category").value;
  const rows = data.rows.filter(
    (x) =>
      (!cat || cat === x.category) &&
      (x.description + " " + x.notes).toLowerCase().includes(q),
  );
  const pages = Math.ceil(rows.length / 8);
  $("#results").innerHTML =
    list(rows.slice((page - 1) * 8, page * 8)) +
    (pages > 1
      ? `<div class="row pager">${button("Previous", "prev", "")} ${page} / ${pages} ${button("Next", "next", "")}</div>`
      : "");
  if (pages > 1) {
    $(".pager button").disabled = page === 1;
    $(".pager button:last-child").disabled = page === pages;
  }
  lucide.createIcons();
}
async function render() {
  const id = ++version,
    v = view();
  modal.close();
  charts.forEach((c) => c.destroy());
  charts = [];
  document.title = "KilaCoin · " + title(v);
  if (v === "home") {
    root.innerHTML = landing();
    chart(
      "#preview",
      [
        22000, 27000, 24000, 31000, 26000, 36000, 29000, 33000, 37500, 34600,
        28400, 32450,
      ],
      11,
    );
  } else if (["login", "register"].includes(v))
    root.innerHTML = auth(v === "register");
  else {
    if (!user) return go("login");
    if (
      ![...nav, "profile", "password"].includes(v) ||
      (user.guest && ["profile", "password"].includes(v))
    )
      return go("dashboard");
    root.innerHTML = shell(v);
    $("#content").textContent = "Loading…";
    lucide.createIcons();
    try {
      const report = await api("report?period=" + period);
      if (id !== version) return;
      data = report;
      $("#content").innerHTML = screen(v);
      if (v === "expenses") {
        page = 1;
        results();
      }
      if ($("#annual"))
        chart("#annual", data.annual, Number(period.slice(5)) - 1);
      if ($("#donut"))
        charts.push(
          new Chart($("#donut"), {
            type: "doughnut",
            data: {
              labels: cats,
              datasets: [
                {
                  data: data.rows.length
                    ? cats.map((c) =>
                        sum(data.rows.filter((x) => x.category === c)),
                      )
                    : [1],
                  backgroundColor: data.rows.length ? colors : ["#eee"],
                },
              ],
            },
            options: {
              animation: false,
              cutout: "74%",
              plugins: {
                legend: { display: false },
                tooltip: {
                  enabled: !!data.rows.length,
                  callbacks: { label: (x) => money(x.raw) },
                },
              },
            },
          }),
        );
    } catch (e) {
      if (id === version)
        $("#content").innerHTML =
          esc(e.message) + " " + button("Retry", "retry");
    }
  }
  lucide.createIcons();
}
function popup(action, r) {
  editing = r;
  const del = action === "delete",
    reset = action === "reset",
    edit = action === "edit";
  const title = reset
    ? "Reset demo data?"
    : del
      ? "Delete expense?"
      : edit
        ? "Edit expense"
        : "Add expense";
  const fields = reset
    ? "<p>Replace your demo expenses and budgets with fresh samples?</p>"
    : del
      ? `<p>Remove ${esc(r.description)} (${money(r.amount)})? This cannot be undone.</p>`
      : field(
          "Description",
          "description",
          "text",
          r?.description,
          'required maxlength="120" placeholder="e.g. Groceries"',
        ) +
        field(
          "Amount (" + user.currency + ")",
          "amount",
          "number",
          r?.amount,
          'required min="0.01" step="0.01" max="9999999999.99"',
        ) +
        `<label>Category<select name="category" required><option value="">Select category</option>${cats.map((c) => `<option ${r?.category === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>` +
        field(
          "Date",
          "date",
          "date",
          r?.date || (period === today() ? iso() : period + "-01"),
          'required min="1900-01-01" max="2099-12-31"',
        ) +
        field(
          "Notes (optional)",
          "notes",
          "text",
          r?.notes,
          'maxlength="500"',
        ) +
        '<div class="warning" id="warn" role="status"></div>';
  modal.innerHTML = `<form id="${action}"><div class="row"><h2>${title}</h2>${button("Close", "close", "text")}</div>${fields}${errorBox}<div class="tools end">${button("Cancel", "close", "")}<button class="${del || reset ? "red" : "primary"}">${reset ? "Reset demo" : del ? "Delete expense" : edit ? "Save changes" : "Save expense"}</button></div></form>`;
  modal.showModal();
  if (edit) warn();
}
async function warn() {
  const id = ++warningVersion,
    f = $("#modal form"),
    m = f.elements.date.value.slice(0, 7),
    a = Number(f.elements.amount.value);
  $("#warn").textContent = "";
  if (!m || !a) return;
  try {
    const report = m === period ? data : await api("report?period=" + m);
    if (id !== warningVersion || !$("#warn")) return;
    const diff =
      cents(sum(report.rows.filter((x) => x.id !== editing?.id))) +
      cents(a) -
      cents(report.budget);
    if (report.budget && diff >= 0)
      $("#warn").textContent = diff
        ? "This puts you " +
          money(diff / 100) +
          " over budget. You can still save."
        : "This uses the rest of your budget.";
  } catch {
    if ($("#warn")) $("#warn").textContent = "Budget check unavailable.";
  }
}
function csv() {
  const quote = (value) => {
    let s = String(value);
    if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const rows = [
    ["Date", "Description", "Category", "Amount", "Currency", "Notes"],
    ...data.rows.map((r) => [
      r.date,
      r.description,
      r.category,
      r.amount.toFixed(2),
      user.currency,
      r.notes,
    ]),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(
      ["\ufeff" + rows.map((r) => r.map(quote).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" },
    ),
  );
  a.download = "KilaCoin-" + period + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const action = b.dataset.action;
  b.disabled = true;
  try {
    if (action === "demo") {
      period = today();
      user = await api("auth/demo", "POST", { period });
      go("dashboard");
    }
    if (action === "logout") {
      $("#toast").hidden = true;
      await api("auth/logout", "POST", {});
      data = user = null;
      period = today();
      go("home");
    }
    if (action === "help") $("#guide").scrollIntoView({ behavior: "smooth" });
    if (action === "retry") render();
    if (action === "csv") csv();
    if (action === "next" || action === "prev") {
      page += action === "next" ? 1 : -1;
      results();
    }
    if (["add", "edit", "delete", "reset"].includes(action))
      popup(
        action,
        data.rows.find((x) => x.id === b.dataset.id),
      );
    if (action === "close") modal.close();
  } catch (err) {
    toast(err.message);
  } finally {
    b.disabled = false;
  }
});
document.addEventListener("input", (e) => {
  if (["search", "category"].includes(e.target.id)) {
    page = 1;
    results();
  }
  if (e.target.closest("dialog") && ["amount", "date"].includes(e.target.name))
    warn();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "month" && e.target.value && e.target.validity.valid) {
    period = e.target.value;
    render();
  }
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target,
    b = Object.fromEntries(new FormData(f)),
    btn = f.querySelector("button:not([type=button])"),
    err = f.querySelector(".error");
  if (btn.disabled) return;
  btn.disabled = true;
  err.textContent = "";
  try {
    if ("confirm" in b && b.confirm !== b.password)
      throw Error("Passwords do not match.");
    delete b.confirm;
    switch (f.id) {
      case "login":
      case "register":
        user = await api("auth/" + f.id, "POST", b);
        period = today();
        return go("dashboard");
      case "password":
        await api("auth/change-password", "PATCH", b);
        user = data = null;
        toast("Password changed. Sign in again.");
        return go("login");
      case "profile":
        user = await api("profile", "PATCH", b);
        break;
      case "settings":
        await api("settings", "PUT", {
          period,
          budget: b.budget ? Number(b.budget) : null,
          currency: b.currency,
        });
        user.currency = b.currency;
        break;
      case "reset":
        await api("demo/reset", "POST", { period: today() });
        user.currency = "INR";
        period = today();
        break;
      case "delete":
        await api("expenses/" + editing.id, "DELETE", {});
        break;
      case "edit":
      case "add":
        await api(
          editing ? "expenses/" + editing.id : "expenses",
          editing ? "PUT" : "POST",
          { ...b, amount: Number(b.amount) },
        );
        period = b.date.slice(0, 7);
        break;
    }
    modal.close();
    toast(f.id === "delete" ? "Expense deleted" : "Changes saved");
    render();
  } catch (errMsg) {
    err.textContent = errMsg.message;
  } finally {
    btn.disabled = false;
  }
});
window.addEventListener("hashchange", () => {
  scrollTo(0, 0);
  render();
});
async function boot() {
  try {
    const r = await fetch("/api/me");
    if (r.ok) user = await r.json();
    else if (r.status !== 401) toast("Account service unavailable.");
  } catch {
    toast("Check your connection.");
  }
  render();
}
boot();
