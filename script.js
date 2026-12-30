// Database format (any .json file the app opens or creates):
//   {
//     "goal": 30000, "goalNote": "Laptop",
//     "entries":   [{ "date", "type": "IN" | "OUT", "amount", "where", "note", "billPay" / "debtPay" (set when a bill or debt payment made it),
//                     "archived", "archivedAt": "YYYY-MM" (the month it was archived) }],
//     "debts":     [{ "type": "OWE" | "OWED", "person", "amount", "date", "due", "note",
//                     "payments": [{ "date", "amount", "note" }] }],
//     "allowance": [{ "start", "end", "note",
//                     "transactions": [{ "date", "type": "IN" | "OUT", "amount", "what", "note" }] }],
//     "bills":     [{ "name", "amount", "due", "repeat": "none" | "weekly" | "monthly" | "yearly", "note",
//                     "paid": true once a bill that does not repeat is paid,
//                     "payments": [{ "date", "amount", "note", "via" (where it came from), "method" (what was used: cash, card...), "for" (the due date it paid), "added" }] }],
//     "budgets":   [{ "month": "YYYY-MM", "allowanceLinked": true once the allowance is added to this month,
//                     "categories": [{ "name", "limit", "note" }],
//                     "expenses":   [{ "date", "category", "amount", "note" }] }]
//   }
// A savings entry to "Allowance" and its record in an allowance period share the same "link".
// Budget expenses and allowance records also get an "added" time, so lists can show the newest on top.
// Dates are YYYY-MM-DD ("due" is "" when there is none). Archived items have "archived": true.

let data = { goal: 0, entries: [] };
let fileHandle = null; // set only when the browser can write to the file directly
let fromFolder = false; // true when auto-loaded from the folder but not yet connected for saving
let loaded = false;
let openName = ""; // file name of the open database
let serverName = null; // database file in use when running through server.py
let serverMode = false;
let showArchived = false;
let debtArchived = false;
let creditArchived = false;
let allowArchived = false;
let expenseArchived = false;
let billsArchived = false;
let archiveMonth = ""; // which month's archive of the savings history is shown ("" = all)
let editing = null; // the entry being edited, or null when adding

const $ = (id) => document.getElementById(id);
const canWrite = "showOpenFilePicker" in window;
const jsonTypes = [{ description: "JSON file", accept: { "application/json": [".json"] } }];
const toCents = (n) => Math.round(n * 100);
const todayText = () => new Date().toLocaleDateString("en-CA"); // local date as YYYY-MM-DD
// The currency is a display setting. Amounts are stored as plain numbers and always shown with two decimals.
const CURRENCIES = ["PHP", "USD", "EUR", "GBP", "JPY", "CNY", "KRW", "INR", "AUD", "CAD", "SGD", "HKD", "MYR", "THB", "IDR", "VND", "AED"];
const currencyFormat = (code) => new Intl.NumberFormat("en-US", { style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 });
let currency = "PHP";
let moneyFormat = currencyFormat(currency);
function setCurrency(code) {
  currency = code;
  moneyFormat = currencyFormat(code);
}
const moneyText = (n) => moneyFormat.format(n);

// ---- Date display (only changes how dates look; the file keeps YYYY-MM-DD) ----
const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
const DATE_FORMATS = {
  iso: (y, m, d) => y + "-" + pad(m) + "-" + pad(d),
  short: (y, m, d) => MONTHS[m - 1].slice(0, 3) + " " + d + ", " + y,
  long: (y, m, d) => MONTHS[m - 1] + " " + d + ", " + y,
  noYear: (y, m, d) => MONTHS[m - 1].slice(0, 3) + " " + d,
  dayFirst: (y, m, d) => d + " " + MONTHS[m - 1].slice(0, 3) + " " + y,
  us: (y, m, d) => pad(m) + "/" + pad(d) + "/" + y,
  eu: (y, m, d) => pad(d) + "/" + pad(m) + "/" + y,
};
const pad = (n) => String(n).padStart(2, "0");

// ---- Themes: every theme is a .json file in the themes folder, and the accent colour can be changed on top of any of them ----
//   { "name": "Light", "mode": "light" | "dark", "colors": { "accent": "#7c3aed", "panel": "#ffffff", ... } }
// The colour names are the variables at the top of style.css, without the leading "--".
// The theme, accent and last look are kept in this browser, like the date format
const ACCENTS = ["#7c3aed", "#2563eb", "#0d9488", "#059669", "#db2777", "#ea580c"];
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i; // theme files may only hold plain colours
const HEX = /^#[0-9a-f]{6}$/i;
let themes = {}; // file name without .json -> { name, mode, colors }
let themeId = "purple";
let accent = ""; // empty keeps the theme's own accent
let applied = []; // the variables set on the page right now

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, amount) => { // 0 gives a, 1 gives b
  const x = rgb(a), y = rgb(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * amount).toString(16).padStart(2, "0")).join("");
};
const brightness = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Everything that belongs to the accent follows the one colour that was picked
function withAccent(colors, mode, pick) {
  const light = mode === "light";
  return {
    ...colors, accent: pick, "accent-2": mix(pick, "#ffffff", 0.15),
    focus: light ? pick : mix(pick, "#ffffff", 0.35),
    soft: mix(pick, "#ffffff", 0.85), "soft-text": mix(pick, "#000000", 0.7),
    nav: mix(pick, colors.panel, light ? 0.88 : 0.8), pill: light ? mix(pick, "#000000", 0.2) : mix(pick, "#ffffff", 0.5),
    glow: light ? mix(pick, "#ffffff", 0.8) : mix(pick, "#000000", 0.6),
  };
}

function applyColors(colors) {
  const root = document.documentElement.style;
  applied.forEach((name) => root.removeProperty("--" + name));
  const all = {
    ...colors,
    "on-accent": brightness(colors.accent) > 0.45 ? "#111111" : "#ffffff", // dark text on a light accent
    arrow: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='" +
      encodeURIComponent(colors.text) + "' stroke-width='2'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E\")",
  };
  applied = Object.keys(all);
  Object.entries(all).forEach(([name, value]) => root.setProperty("--" + name, value));
}

// A theme file is used only when it has a name and plain colours, including the ones the accent needs
function cleanTheme(file) {
  const colors = file && typeof file.colors === "object" && file.colors ? file.colors : {};
  const valid = Object.fromEntries(Object.entries(colors).filter(([key, value]) => /^[a-z0-9-]+$/.test(key) && typeof value === "string" && COLOR.test(value)));
  const needed = ["accent", "panel", "text"];
  if (typeof file?.name !== "string" || !file.name.trim() || needed.some((key) => !HEX.test(valid[key] || ""))) return null;
  return { name: file.name.trim(), mode: file.mode === "light" ? "light" : "dark", colors: valid };
}

function showTheme() {
  const theme = themes[themeId];
  if (!theme) return; // without theme files the style sheet's colours stay
  const colors = accent ? withAccent(theme.colors, theme.mode, accent) : theme.colors;
  applyColors(colors);
  try { localStorage.setItem("themeColors", JSON.stringify(colors)); } catch {}
}

try {
  themeId = localStorage.getItem("theme") || themeId;
  const picked = localStorage.getItem("accent");
  if (HEX.test(picked)) accent = picked;
  const last = JSON.parse(localStorage.getItem("themeColors")); // the last look, so the page does not flash
  if (last && HEX.test(last.accent || "")) applyColors(last);
} catch {}
let dateFormat = "iso";
try {
  const saved = localStorage.getItem("dateFormat");
  if (Object.hasOwn(DATE_FORMATS, saved)) dateFormat = saved;
  if (CURRENCIES.includes(localStorage.getItem("currency"))) setCurrency(localStorage.getItem("currency"));
} catch {}

function showDate(text, format = dateFormat) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return text;
  const [y, m, d] = match.slice(1).map(Number);
  return MONTHS[m - 1] ? DATE_FORMATS[format](y, m, d) : text;
}

// Throws on bad data, so it is never silently erased on the next save
function parse(text) {
  const db = JSON.parse(text);
  if (!db || !(Number(db.goal) >= 0) || !Array.isArray(db.entries)) {
    throw new Error("This is not a savings database.");
  }
  const entries = db.entries.map((e, i) => {
    if (!e || typeof e.date !== "string" || (e.type !== "IN" && e.type !== "OUT") || !(Number(e.amount) > 0)) {
      throw new Error("Entry " + (i + 1) + " has a missing or wrong value.");
    }
    const entry = { date: e.date, type: e.type, amount: Number(e.amount), where: String(e.where || ""), note: String(e.note || "") };
    if (e.archived === true && e.auto !== true) { // an "auto" archive came from an earlier version: it is plain history again
      entry.archived = true;
      if (typeof e.archivedAt === "string") entry.archivedAt = e.archivedAt; // the month it was archived
    }
    if (typeof e.link === "string") entry.link = e.link;
    if (typeof e.billPay === "string") entry.billPay = e.billPay; // ties it to the bill payment that made it
    if (typeof e.debtPay === "string") entry.debtPay = e.debtPay; // ...or to the debt payment
    if (typeof e.creditPay === "string") entry.creditPay = e.creditPay; // ...or to a credit card payment
    return entry;
  });
  // A new database has no debts or allowance yet
  const money = (n) => Number(n) > 0;
  const check = (list, name, valid) => (list || []).map((x, i) => {
    if (!x || !valid(x)) throw new Error("Entry " + (i + 1) + " in " + name + " has a missing or wrong value.");
    return x;
  });
  const debts = check(db.debts, "debts", (d) => (d.type === "OWE" || d.type === "OWED") && money(d.amount) &&
    typeof d.person === "string" && typeof d.due === "string" && typeof d.date === "string" &&
    Array.isArray(d.payments) && d.payments.every((p) => p && money(p.amount) && typeof p.date === "string"));
  const isMove = (a) => a && (a.type === "IN" || a.type === "OUT") &&
    money(a.amount) && typeof a.date === "string" && typeof a.what === "string";
  // Each allowance item is a period holding its own received/spent records
  const allowance = check(db.allowance, "allowance", (p) => typeof p.start === "string" &&
    typeof p.end === "string" && Array.isArray(p.transactions) && p.transactions.every(isMove));
  // The first budget version had one list of limits and one list of expenses for every month
  if (Array.isArray(db.expenses)) {
    const months = new Set([todayText().slice(0, 7), ...db.expenses.map((e) => String(e && e.date).slice(0, 7))]);
    db.budgets = [...months].sort().map((month) => ({
      month,
      categories: (db.budgets || []).map((c) => ({ name: c.name, limit: c.limit })),
      expenses: db.expenses.filter((e) => String(e && e.date).startsWith(month)),
    }));
  }
  const isExpense = (e) => e && typeof e.date === "string" && typeof e.category === "string" && money(e.amount);
  const budgets = check(db.budgets, "budgets", (b) => /^\d{4}-\d{2}$/.test(b.month) &&
    Array.isArray(b.categories) && b.categories.every((c) => c && typeof c.name === "string" && c.name.trim() !== "" && money(c.limit)) &&
    Array.isArray(b.expenses) && b.expenses.every(isExpense));
  const bills = check(db.bills, "bills", (b) => typeof b.name === "string" && b.name.trim() !== "" && money(b.amount) &&
    typeof b.due === "string" && Object.hasOwn(REPEATS, b.repeat) && Array.isArray(b.payments) &&
    b.payments.every((p) => p && money(p.amount) && typeof p.date === "string" && typeof p.for === "string"));
  // Credit cards: a limit, the balance already owed when it was added, purchases (with extras such as tax) and payments
  const isExtra = (x) => x && typeof x.label === "string" && ["percent", "fixed", "formula"].includes(x.mode) && Number.isFinite(safeFormula(String(x.value), 100));
  const credit = check(db.credit, "credit", (k) => typeof k.name === "string" && k.name.trim() !== "" && money(k.limit) &&
    (k.billingDay === undefined || (Number.isInteger(k.billingDay) && k.billingDay >= 1 && k.billingDay <= 31 && Number.isInteger(k.dueDays) && k.dueDays >= 0 && k.dueDays <= 365)) &&
    (k.extras === undefined || (Array.isArray(k.extras) && k.extras.every(isExtra))) && (k.increases === undefined || (Array.isArray(k.increases) && k.increases.every((x) => x && typeof x.date === "string" && Number.isFinite(Number(x.amount))))) && Array.isArray(k.charges) && Array.isArray(k.payments) &&
    k.charges.every((x) => x && typeof x.date === "string" && typeof x.what === "string" && money(x.amount) && Array.isArray(x.extras) && x.extras.every(isExtra)) &&
    k.payments.every((p) => p && money(p.amount) && typeof p.date === "string"));
  return { goal: Number(db.goal), goalNote: String(db.goalNote || ""), entries, debts, allowance, budgets, bills, credit };
}

function serialize(d) {
  return JSON.stringify(d, null, 2) + "\n";
}

// Remember the last database file (a web page can only store the handle in IndexedDB)
function store(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("savings-tracker", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("files", mode);
      const request = action(tx.objectStore("files"));
      tx.oncomplete = () => { open.result.close(); resolve(request.result); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

// Not being able to remember the file must never block loading or saving
async function recentFiles() {
  return (await store("readonly", (files) => files.get("recent")).catch(() => null)) || [];
}

async function remember(handle) {
  try {
    if (!handle) return await store("readwrite", (files) => files.delete("last"));
    await store("readwrite", (files) => files.put(handle, "last"));
    const others = [];
    for (const other of await recentFiles()) {
      if (!(await handle.isSameEntry(other))) others.push(other);
    }
    await store("readwrite", (files) => files.put([handle, ...others].slice(0, 8), "recent"));
  } catch {}
}

// Name of the open database, shown in the header
function showCurrent(name) {
  openName = name;
  $("currentName").textContent = name.replace(/\.json$/i, "");
}

// Show the main view
function showLoaded() {
  loaded = true;
  showArchived = debtArchived = allowArchived = expenseArchived = billsArchived = false;
  archiveMonth = "";
  render();
  $("gearBtn").hidden = false;
  showCurrent(serverMode ? serverName : fileHandle ? fileHandle.name : openName || "savings_db.json");
}

const NO_SAVE = "This browser cannot save to the file. Start the app with server.py (or start.bat).";

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, { cache: "no-store", ...options });
  } catch {
    throw new Error("The server is not running. Start server.py again.");
  }
  if (response.status === 409) throw new Error("A database with that name already exists.");
  if (!response.ok) throw new Error("Server error " + response.status + ".");
  return response;
}

function putDatabase(name, db, extra) {
  return request(encodeURIComponent(name), {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...extra },
    body: serialize(db),
  });
}

// Apply a change, then save it to the database file
// ---- A new item is announced: a dark bar sweeps over its row, a message slides in, and the bar sweeps away ----
const rowText = (el) => { // buttons are left out: an old row losing its Undo button is not a new row
  const copy = el.cloneNode(true);
  copy.querySelectorAll("button").forEach((b) => b.remove());
  return copy.textContent.replace(/\s+/g, " ").trim();
};
function snapshot(selector) { // how many of each row are on screen now
  const seen = new Map();
  document.querySelectorAll(selector).forEach((el) => seen.set(rowText(el), (seen.get(rowText(el)) || 0) + 1));
  return seen;
}
function announce(selector, before, message) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const seen = new Map(before);
  // Rows that were not there before. Going from the bottom, an identical older row is not mistaken for the new one on top.
  [...document.querySelectorAll(selector)].reverse().filter((el) => {
    const left = seen.get(rowText(el)) || 0;
    if (left > 0) seen.set(rowText(el), left - 1);
    return left === 0;
  }).slice(0, 3).forEach((el) => sweep(el, message));
}
function sweep(el, message) {
  const bar = make("div", "sweep", "");
  bar.append(make("span", "", message));
  bar.style.setProperty("--skew", Math.min(60, el.getBoundingClientRect().height * 0.45) + "px"); // the slant of the two ends
  const wrap = el.tagName === "TR" ? el.closest(".table-wrap") : null;
  if (wrap) { // a table row cannot hold the bar, so it is laid over the row inside its card
    const box = wrap.getBoundingClientRect(), row = el.getBoundingClientRect();
    Object.assign(bar.style, {
      left: row.left - box.left - wrap.clientLeft + wrap.scrollLeft + "px", top: row.top - box.top - wrap.clientTop + wrap.scrollTop + "px",
      width: row.width + "px", height: row.height + "px",
    });
    wrap.append(bar);
  } else {
    bar.classList.add("inside");
    el.append(bar);
  }
  setTimeout(() => bar.remove(), 2000); // a timer, because a hidden panel never finishes its animation
}

// added: where the new item shows up, as { rows: selector, message }, so it can be announced
async function save(change, added = null) {
  const before = added && snapshot(added.rows);
  try {
    let handle = fileHandle;
    if (!serverMode) {
      if (!canWrite) throw new Error(NO_SAVE);
      if (!handle && fromFolder) [handle] = await window.showOpenFilePicker({ types: jsonTypes });
      if (!handle) throw new Error("Open a database first.");
    }
    // Re-read first so edits made by hand in the file are kept
    const next = parse(serverMode
      ? await (await request(encodeURIComponent(serverName))).text()
      : await (await handle.getFile()).text());
    change(next);
    if (serverMode) {
      await putDatabase(serverName, next);
    } else {
      const stream = await handle.createWritable();
      await stream.write(serialize(next));
      await stream.close();
      fileHandle = handle;
      fromFolder = false;
      remember(handle);
      showCurrent(handle.name);
    }
    $("status").textContent = "";
    data = next;
    render();
    if (added) announce(added.rows, before, added.message);
    return true;
  } catch (err) {
    $("status").textContent = "Not saved. " + err.message;
    return false;
  }
}

// One pop-up for every confirmation
function ask(title, text, label, danger, change, done) {
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = text;
  $("confirmError").textContent = "";
  $("okBtn").textContent = label;
  $("okBtn").className = danger ? "danger" : "";
  $("okBtn").onclick = async () => {
    $("okBtn").disabled = true;
    if (await save(change)) {
      $("confirmDialog").close();
      if (done) done();
    }
    else $("confirmError").textContent = $("status").textContent;
    $("okBtn").disabled = false;
  };
  $("confirmDialog").showModal();
}

// An inner box lets long text wrap downward instead of widening the table
function wrapText(cell, className) {
  cell.className = className;
  const text = document.createElement("div");
  text.textContent = cell.textContent;
  cell.replaceChildren(text);
}

const ARCHIVE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>';

function actionButton(label, className, onclick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.className = className;
  btn.onclick = onclick;
  if (label === "Archive") { // shown as an icon; the name stays for tooltips and screen readers
    btn.innerHTML = ARCHIVE_ICON;
    btn.classList.add("icon");
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
  return btn;
}

// The month picker of the archive: every month something was archived in, newest first
function renderArchiveMonths() {
  const months = [...new Set(data.entries.filter((e) => e.archived).map((e) => e.archivedAt || "earlier"))]
    .sort((a, b) => (a === "earlier") - (b === "earlier") || b.localeCompare(a));
  if (!months.includes(archiveMonth)) archiveMonth = "";
  $("archiveMonth").replaceChildren(new Option("All months", ""), ...months.map((m) => new Option(m === "earlier" ? "Earlier" : monthName(m), m)));
  $("archiveMonth").value = archiveMonth;
  $("archiveMonthBox").hidden = !showArchived || months.length === 0;
}
$("archiveMonth").onchange = () => {
  archiveMonth = $("archiveMonth").value;
  render();
};

// Deposits and withdrawals added up per place, the busiest places first
const PLACES_SHOWN = 5;
let placesExpanded = false;
function renderPlaces(entries) {
  const byPlace = new Map();
  entries.forEach((e) => {
    const key = e.where.trim().toLowerCase();
    const place = byPlace.get(key) || { name: e.where.trim(), IN: 0, OUT: 0 };
    place[e.type] += Math.round(e.amount * 100);
    byPlace.set(key, place);
  });
  const places = [...byPlace.values()].sort((a, b) => b.IN + b.OUT - (a.IN + a.OUT));
  $("placeCard").hidden = places.length === 0;
  $("placeToggle").hidden = places.length <= PLACES_SHOWN;
  $("placeToggle").textContent = placesExpanded ? "Show less" : "Show all (" + places.length + ")";
  $("placeRows").replaceChildren();
  places.slice(0, placesExpanded ? places.length : PLACES_SHOWN).forEach((p) => {
    const { row } = addRow("placeRows", [p.name, p.IN ? "+" + moneyText(p.IN / 100) : "—", p.OUT ? "−" + moneyText(p.OUT / 100) : "—"]);
    row.lastChild.remove(); // no buttons here
    wrapText(row.cells[0], "name-cell");
    row.cells[1].className = p.IN ? "money-in" : "muted-cell";
    row.cells[2].className = p.OUT ? "money-out" : "muted-cell";
  });
}
$("placeToggle").onclick = () => {
  placesExpanded = !placesExpanded;
  render();
};

function render() {
  // Archived entries do not count toward the balance
  const cents = data.entries.filter((e) => !e.archived).reduce(
    (sum, e) => sum + Math.round(e.amount * 100) * (e.type === "IN" ? 1 : -1), 0);
  const balance = cents / 100;
  const live = data.entries.filter((e) => !e.archived);
  const totalOf = (type) => live.filter((e) => e.type === type).reduce((sum, e) => sum + Math.round(e.amount * 100), 0) / 100;

  $("app").hidden = false;
  renderDebts();
  renderAllowance();
  renderBudget();
  renderBills();
  renderCredit();
  renderOverview();
  $("balance").textContent = moneyText(balance);
  $("totalIn").textContent = moneyText(totalOf("IN"));
  $("totalOut").textContent = moneyText(totalOf("OUT"));
  renderPlaces(live);
  const percent = data.goal ? Math.max(0, Math.min(100, Math.floor((balance / data.goal) * 100))) : 0; // 100% only when the goal is really reached
  $("ring").style.setProperty("--pct", percent);
  $("ringText").textContent = data.goal ? percent + "%" : "—";
  $("goalEdit").textContent = data.goal ? "Edit goal" : "Set a goal";
  $("goalText").textContent = !data.goal ? "No goal set yet."
    : balance >= data.goal ? "Goal of " + moneyText(data.goal) + " reached!"
    : moneyText(data.goal - balance) + " left to reach " + moneyText(data.goal);
  $("goalReason").textContent = data.goalNote || "";
  $("goalReason").hidden = !data.goalNote;

  const archivedCount = data.entries.filter((e) => e.archived).length;
  renderArchiveMonths();
  $("historyTitle").textContent = showArchived ? "Archived" : "History";
  $("archiveToggle").textContent = showArchived ? "Back to history" : "Archived (" + archivedCount + ")";
  $("addBtn").hidden = showArchived;

  $("rows").replaceChildren();
  const list = data.entries.filter((e) => Boolean(e.archived) === showArchived &&
    (!showArchived || !archiveMonth || (e.archivedAt || "earlier") === archiveMonth))
    .reverse(); // newest added on top
  // The history card shows only the newest few; View all has the rest
  list.slice(0, showArchived ? list.length : RECENT).forEach((e) => entryRow($("rows"), e, showArchived));
  $("viewAllBtn").hidden = showArchived || list.length <= RECENT;
  $("viewAllBtn").textContent = "View all (" + list.length + ")";
  renderAll();
}

function entryRow(tbody, e, archived) {
  const row = tbody.insertRow();
  row.className = e.type === "IN" ? "in" : "out";
  const kind = e.type === "IN" ? "Deposit" : "Withdraw";
  [showDate(e.date), kind, (e.type === "IN" ? "+" : "−") + moneyText(e.amount), e.where, e.note]
    .forEach((value) => (row.insertCell().textContent = value));

  wrapText(row.cells[3], "name-cell");
  wrapText(row.cells[4], "note-cell");
  const summary = kind + " of " + moneyText(e.amount) + " on " + showDate(e.date);
  const key = JSON.stringify(e);
  // A withdrawal to the allowance is archived, restored or deleted together with its allowance record
  const edit = (apply) => (d) => changeItem("entries", key, (list, i) => {
    const entry = list[i];
    apply(list, i);
    syncTransfer(d, entry);
  })(d);
  const cell = row.insertCell();
  cell.className = "row-actions";
  if (!archived) {
    cell.append(actionButton("Edit", "small", () => openEntry(e)),
      actionButton("Archive", "small", () => ask("Archive entry?",
      summary + " will be hidden and no longer counted in your balance." +
      (e.link ? " The matching amount in your allowance is removed too." : ""), "Archive", false,
      edit((list, i) => {
        list[i].archived = true;
        list[i].archivedAt = todayText().slice(0, 7);
      }))));
  } else {
    cell.append(
      actionButton("Unarchive", "small", () => ask("Unarchive entry?",
        summary + " will return to your history and balance." +
        (isTransfer({ ...e, archived: false }) ? " The matching amount in your allowance is restored too." : ""), "Unarchive", false,
        edit((list, i) => {
          delete list[i].archived;
          delete list[i].archivedAt;
        }))),
      actionButton("Delete", "small delete", () => ask("Delete permanently?",
        summary + " will be deleted. This cannot be undone.", "Delete", true,
        edit((list, i) => list.splice(i, 1)))));
  }
}

// ---- View all: a big pop-up with the whole list, a page at a time ----
const RECENT = 5; // rows shown on a card
const PAGE = 10; // rows on a page of the pop-up
let allView = null; // { title, columns, items(), build(tbody, item), date, amount, place, text, type?, placeLabel, page }
const noFilters = () => ({ q: "", from: "", to: "", type: "", min: "", max: "", place: "" });

function openAll(view) {
  allView = { ...view, page: 0, filters: noFilters() };
  $("allTitle").textContent = view.title;
  $("allHead").replaceChildren(...view.columns.map((name) => make("th", "", name)));
  $("fTypeBox").hidden = !view.type; // only lists that have two kinds of record
  $("fType").replaceChildren(new Option("All types", ""), ...(view.types || [["IN", "Deposit"], ["OUT", "Withdraw"]]).map(([value, name]) => new Option(name, value)));
  showFilters();
  $("allDialog").showModal();
  renderAll();
}

// Puts the filter values back into their boxes
function showFilters() {
  const f = allView.filters;
  $("fSearch").value = f.q;
  $("fFrom").value = f.from;
  $("fTo").value = f.to;
  $("fType").value = f.type;
  $("fMin").value = f.min;
  $("fMax").value = f.max;
}

function matchesFilters(view, f, item) {
  const date = view.date(item);
  const amount = view.amount(item);
  return (!f.from || date >= f.from) && (!f.to || date <= f.to) &&
    (f.min === "" || amount >= Number(f.min)) && (f.max === "" || amount <= Number(f.max)) &&
    (!f.type || view.type(item) === f.type) && (!f.place || view.place(item) === f.place) &&
    f.q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => view.text(item).toLowerCase().includes(word)); // every word, in any order
}

function renderAll() {
  if (!allView || !$("allDialog").open) return;
  const all = allView.items();
  const places = [...new Set(all.map(allView.place))].sort((a, b) => a.localeCompare(b));
  if (!places.includes(allView.filters.place)) allView.filters.place = "";
  $("fPlace").replaceChildren(new Option("All " + allView.placeLabel.toLowerCase(), ""), ...places.map((p) => new Option(p, p)));
  $("fPlace").value = allView.filters.place;
  const items = all.filter((item) => matchesFilters(allView, allView.filters, item));
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  allView.page = Math.min(allView.page, pages - 1);
  $("allRows").replaceChildren();
  items.slice(allView.page * PAGE, (allView.page + 1) * PAGE).forEach((item) => allView.build($("allRows"), item));
  $("allPage").textContent = "Page " + (allView.page + 1) + " of " + pages + " · " + items.length +
    (items.length === 1 ? " record" : " records") + (items.length < all.length ? " (of " + all.length + ")" : "");
  $("allPrev").disabled = allView.page === 0;
  $("allNext").disabled = allView.page >= pages - 1;
}
$("allPrev").onclick = () => { allView.page--; renderAll(); };
$("allNext").onclick = () => { allView.page++; renderAll(); };
// Every change to a filter starts again from the first page
function applyFilters() {
  allView.filters = { q: $("fSearch").value, from: $("fFrom").value, to: $("fTo").value, type: $("fType").value,
    min: $("fMin").value, max: $("fMax").value, place: $("fPlace").value };
  allView.page = 0;
  renderAll();
}
$("allFilters").addEventListener("input", applyFilters);
$("fType").addEventListener("change", applyFilters); // the styled boxes announce a pick with "change"
$("fPlace").addEventListener("change", applyFilters);
$("allFilters").onsubmit = (event) => event.preventDefault(); // Enter in the search box must not reload the page
$("fReset").onclick = () => {
  allView.filters = noFilters();
  allView.page = 0;
  showFilters();
  renderAll();
};
$("allClose").onclick = () => { $("allDialog").close(); allView = null; };
$("allDialog").addEventListener("close", () => { allView = null; });

$("viewAllBtn").onclick = () => openAll({
  title: "History", columns: ["Date", "Type", "Amount", "Where", "Note", ""],
  items: () => data.entries.filter((e) => !e.archived).reverse(),
  date: (e) => e.date, amount: (e) => Number(e.amount), type: (e) => e.type, place: (e) => e.where, placeLabel: "Where",
  text: (e) => [e.date, e.type === "IN" ? "deposit" : "withdraw", e.amount, e.where, e.note].join(" "),
  build: (tbody, e) => entryRow(tbody, e, false),
});

// handle is null when the browser cannot write to the file directly
function load(text, name, handle) {
  data = parse(text);
  fileHandle = handle;
  fromFolder = false;
  openName = name;
  showLoaded();
  remember(handle);
  $("status").textContent = "";
}

function showError(err) {
  if (err.name === "AbortError") return; // user pressed Cancel
  $("status").textContent = err.message;
}

// With server.py, a file picked from anywhere is copied into the app folder
async function importToServer(file) {
  const db = parse(await file.text());
  const name = file.name.replace(/\.json$/i, "").replace(/[^A-Za-z0-9_ \-]+/g, " ").trim().slice(0, 55) + ".json";
  const names = await (await request("api/databases")).json();
  if (!names.includes(name)) {
    await putDatabase(name, db, { "If-None-Match": "*" });
  } else {
    const existing = parse(await (await request(encodeURIComponent(name))).text());
    if (serialize(existing) !== serialize(db)) {
      throw new Error("A different database named " + name + " already exists. Rename your file first.");
    }
  }
  await openFromServer(name);
}

$("openBtn").onclick = async () => {
  closeMenu();
  if (serverMode || !canWrite) return $("fileInput").click();
  try {
    const [handle] = await window.showOpenFilePicker({ types: jsonTypes });
    const file = await handle.getFile();
    load(await file.text(), file.name, handle);
  } catch (err) {
    showError(err);
  }
};

$("fileInput").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (serverMode) await importToServer(file);
    else load(await file.text(), file.name, null);
  } catch (err) {
    showError(err);
  }
  event.target.value = "";
};

function choice(name, current, open) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = name.replace(/\.json$/i, "");
  if (current) button.setAttribute("aria-current", "true");
  button.onclick = async () => {
    closeMenu();
    try {
      await open();
    } catch (err) {
      showError(err);
    }
  };
  const item = document.createElement("li");
  item.append(button);
  return item;
}

function closeMenu() {
  $("dbMenu").hidden = true;
  $("switchBtn").setAttribute("aria-expanded", "false");
}

$("switchBtn").onclick = async () => {
  if (!$("dbMenu").hidden) return closeMenu();
  try {
    let items;
    if (serverMode) {
      const names = await (await request("api/databases")).json();
      items = names.map((name) => choice(name, loaded && name === serverName, () => openFromServer(name)));
    } else {
      // Without the server, the browser only knows files opened before
      items = await Promise.all((await recentFiles()).map(async (handle) => {
        const current = Boolean(fileHandle) && (await handle.isSameEntry(fileHandle));
        return choice(handle.name, current, async () => {
          if ((await handle.requestPermission({ mode: "readwrite" })) !== "granted") return;
          const file = await handle.getFile();
          load(await file.text(), file.name, handle);
        });
      }));
    }
    // The open database is always listed, even if it was only read from the folder
    if (!serverMode && loaded && !items.some((item) => item.firstChild.hasAttribute("aria-current"))) {
      items.unshift(choice(openName, true, () => {}));
    }
    $("dbChoices").replaceChildren(...items);
    $("dbNote").hidden = serverMode;
    $("dbNote").textContent = "Not connected to server.py, so other databases in the folder cannot be listed.";
    $("dbMenu").hidden = false;
    $("switchBtn").setAttribute("aria-expanded", "true");
  } catch (err) {
    showError(err);
  }
};
// Close the menu on an outside click or Esc
document.addEventListener("click", (event) => {
  if (!$("dbCurrent").contains(event.target)) closeMenu();
});
$("dbCurrent").onkeydown = (event) => {
  if (event.key === "Escape") {
    closeMenu();
    $("switchBtn").focus();
  }
};

const NEEDS_SERVER = "To create a database in this browser, run python server.py and open http://localhost.";

// Write a whole database to a new file (without server.py)
async function createDatabase(db, name) {
  if (!canWrite) throw new Error(NEEDS_SERVER);
  const handle = await window.showSaveFilePicker({ suggestedName: name, types: jsonTypes });
  const stream = await handle.createWritable();
  await stream.write(serialize(db));
  await stream.close();
  fileHandle = handle;
  data = parse(serialize(db));
  fromFolder = false;
  showLoaded();
  remember(fileHandle);
  $("status").textContent = "";
}

function openNewDialog() {
  $("createForm").reset();
  $("newError").textContent = "";
  $("newDialog").showModal();
  $("dbName").focus();
}
$("newDbBtn").onclick = openNewDialog;
$("newClose").onclick = () => $("newDialog").close();

// Try the savings_db.json beside index.html (only works when served by a web server)
async function loadFromFolder() {
  try {
    const response = await fetch("savings_db.json", { cache: "no-store" });
    if (!response.ok) throw new Error("not found");
    const text = await response.text();
    if (loaded) return;
    data = parse(text);
    fileHandle = null;
    fromFolder = true;
    showLoaded();
    $("status").textContent = canWrite
      ? "Loaded savings_db.json. On your first change, pick that file so it can be saved."
      : "";
  } catch (err) {
    if (loaded) return;
    // A file that exists but is broken should be reported, not hidden
    $("status").textContent = err instanceof SyntaxError || err.message.startsWith("Entry")
      ? "savings_db.json could not be read. " + err.message
      : "Pick a database or click + New to start.";
  }
}

// ---- Running through server.py ----

async function openFromServer(name) {
  data = parse(await (await request(encodeURIComponent(name))).text());
  serverName = name;
  showLoaded();
  $("status").textContent = "";
}

async function startServerMode(names) {
  serverMode = true;
  const name = names[0]; // always start with the first .json file, alphabetically
  if (!name) return ($("status").textContent = "Pick a database or click + New to start.");
  await openFromServer(name).catch((err) => ($("status").textContent = name + " could not be read. " + err.message));
}

$("createForm").onsubmit = async (event) => {
  event.preventDefault();
  const base = $("dbName").value.trim().replace(/\.json$/i, "").trim();
  if (!/^[A-Za-z0-9_ \-]{1,55}$/.test(base)) {
    $("newError").textContent = "Use only letters, numbers, spaces, _ and -.";
    return;
  }
  const name = base + ".json";
  const empty = { goal: 0, entries: [] };
  try {
    if (serverMode) {
      await putDatabase(name, empty, { "If-None-Match": "*" });
      await openFromServer(name);
    } else {
      await createDatabase(empty, name);
    }
    $("newDialog").close();
  } catch (err) {
    if (err.name !== "AbortError") $("newError").textContent = err.message;
  }
};

$("archiveToggle").onclick = () => {
  showArchived = !showArchived;
  render();
};
// Each choice is previewed with today's date
$("dateFormat").replaceChildren(...Object.keys(DATE_FORMATS).map((key) => new Option(showDate(todayText(), key), key)));
$("dateFormat").value = dateFormat;
$("dateFormat").onchange = () => {
  dateFormat = $("dateFormat").value;
  try { localStorage.setItem("dateFormat", dateFormat); } catch {}
  savePreferences();
  render();
};

const currencyNames = new Intl.DisplayNames("en", { type: "currency" });
$("currency").replaceChildren(...CURRENCIES.map((code) => {
  const symbol = currencyFormat(code).formatToParts(0).find((part) => part.type === "currency").value;
  return new Option(symbol + "  " + currencyNames.of(code), code);
}));
$("currency").value = currency;
$("currency").onchange = () => {
  setCurrency($("currency").value);
  try { localStorage.setItem("currency", currency); } catch {}
  savePreferences();
  if (!$("app").hidden) render();
};

// Display choices are kept in preferences.json next to server.py, so every browser and address sees them.
// Browser storage only keeps a copy, so the page does not flash before the file arrives.
let slim = false; // sidebar shows icons only
try { slim = localStorage.getItem("slim") === "1"; } catch {}
let preferencesTimer = 0;
function savePreferences() {
  clearTimeout(preferencesTimer); // the colour picker sends many changes while it is dragged
  preferencesTimer = setTimeout(() => {
    fetch("api/preferences", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dateFormat, currency, theme: themeId, accent, slim }) }).catch(() => {});
  }, 300);
}
async function loadPreferences() {
  const saved = await fetch("api/preferences", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!saved || typeof saved !== "object") return; // no server: browser storage is all there is
  if (Object.keys(saved).length === 0) return savePreferences(); // first run with this file: keep what this browser had
  if (Object.hasOwn(DATE_FORMATS, saved.dateFormat)) dateFormat = saved.dateFormat;
  if (CURRENCIES.includes(saved.currency)) setCurrency(saved.currency);
  if (typeof saved.theme === "string") themeId = saved.theme;
  accent = HEX.test(saved.accent || "") ? saved.accent : "";
  if (typeof saved.slim === "boolean") slim = saved.slim;
  try {
    localStorage.setItem("slim", slim ? "1" : "0");
    localStorage.setItem("dateFormat", dateFormat);
    localStorage.setItem("currency", currency);
    localStorage.setItem("theme", themeId);
    accent ? localStorage.setItem("accent", accent) : localStorage.removeItem("accent");
  } catch {}
  $("dateFormat").value = dateFormat;
  $("currency").value = currency;
  showSidebar();
  if (!$("app").hidden) render(); // only once a database is showing
}

async function loadThemes() {
  const files = await fetch("api/themes", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  const loaded = await Promise.all(files.map((file) => fetch("themes/" + file, { cache: "no-store" })
    .then((r) => r.json()).then((theme) => [file.replace(/\.json$/, ""), cleanTheme(theme)]).catch(() => null)));
  themes = Object.fromEntries(loaded.filter((item) => item && item[1]));
  const ids = Object.keys(themes).sort((a, b) => (a === "purple" ? -1 : b === "purple" ? 1 : themes[a].name.localeCompare(themes[b].name)));
  if (!themes[themeId]) themeId = themes.purple ? "purple" : ids[0];
  $("themeRow").hidden = $("accentGroup").hidden = ids.length === 0; // both need a theme file to work from
  $("theme").replaceChildren(...ids.map((id) => new Option(themes[id].name, id)));
  $("theme").value = themeId;
  showTheme();
  drawAccents();
}
$("theme").onchange = () => {
  themeId = $("theme").value;
  try { localStorage.setItem("theme", themeId); } catch {}
  savePreferences();
  showTheme();
  drawAccents();
};

// The accent: a few ready colours and any colour of your own. Without a pick the theme's own accent is used.
function setAccent(pick) {
  accent = pick;
  try { pick ? localStorage.setItem("accent", pick) : localStorage.removeItem("accent"); } catch {}
  savePreferences();
  showTheme();
  drawAccents();
}
function drawAccents() {
  const current = (accent || themes[themeId]?.colors.accent || "#7c3aed").toLowerCase();
  $("accentSwatches").replaceChildren(...ACCENTS.map((pick) => {
    const swatch = make("button", "swatch");
    swatch.type = "button";
    swatch.style.background = pick;
    swatch.title = pick;
    swatch.setAttribute("role", "radio");
    swatch.setAttribute("aria-checked", String(pick === current));
    swatch.setAttribute("aria-label", "Accent " + pick);
    swatch.onclick = () => setAccent(pick);
    return swatch;
  }));
  $("accentCustom").value = current;
  $("accentReset").hidden = !accent;
}
$("accentCustom").oninput = () => setAccent($("accentCustom").value);
$("accentReset").onclick = () => setAccent("");
drawAccents();
loadPreferences().then(loadThemes); // the saved theme and accent are known before the theme files are applied

$("gearBtn").onclick = () => $("settingsDialog").showModal();
$("settingsClose").onclick = () => $("settingsDialog").close();
$("resetBtn").onclick = () => {
  $("settingsDialog").close();
  const name = serverName || (fileHandle && fileHandle.name) || "savings_db.json";
  ask("Reset database?", "All savings, debts, allowance, budget, bills and credit in " + name + " will be erased. This cannot be undone.",
    "Reset", true, (d) => {
      d.goal = 0;
      d.goalNote = "";
      d.entries = [];
      d.debts = [];
      d.allowance = [];
      d.budgets = [];
      d.bills = [];
      d.credit = [];
    });
};
$("cancelBtn").onclick = () => $("confirmDialog").close();

// Runs when the page opens: last used file first, then the folder
async function autoLoad() {
  if (location.protocol.startsWith("http")) {
    const names = await fetch("api/databases").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (Array.isArray(names)) return startServerMode(names);
  }
  let handle = null;
  if (canWrite) handle = await store("readonly", (files) => files.get("last")).catch(() => null);
  if (!handle) return loadFromFolder();

  const open = async () => {
    const file = await handle.getFile();
    load(await file.text(), file.name, handle);
  };
  try {
    if ((await handle.queryPermission({ mode: "readwrite" })) === "granted") return await open();
    // The browser needs a click before it allows access again
    showCurrent("none");
    $("status").textContent = "Pick " + handle.name + " from the database dropdown to reconnect.";
  } catch (err) {
    remember(null); // moved, deleted or unreadable
    await loadFromFolder();
  }
}

$("goalEdit").onclick = () => { // the goal is changed in a dialog, filled with the current goal
  $("goal").value = data.goal || "";
  $("goalNote").value = data.goalNote || "";
  $("goalClear").hidden = !data.goal;
  $("goalError").textContent = "";
  $("goalDialog").showModal();
};
$("goalClose").onclick = () => $("goalDialog").close();
$("goalClear").onclick = async () => {
  if (await save((d) => Object.assign(d, { goal: 0, goalNote: "" }))) $("goalDialog").close();
  else $("goalError").textContent = $("status").textContent;
};
$("goalForm").onsubmit = async (event) => {
  event.preventDefault();
  const goal = Number($("goal").value);
  const goalNote = $("goalNote").value.trim();
  if (await save((d) => Object.assign(d, { goal, goalNote }))) $("goalDialog").close();
  else $("goalError").textContent = $("status").textContent;
};

function openEntry(entry) {
  editing = entry ? JSON.stringify(entry) : null;
  $("entryTitle").textContent = entry ? "Edit entry" : "Add entry";
  $("entrySubmit").textContent = entry ? "Save changes" : "Add";
  $("date").value = entry ? entry.date : todayText();
  $("type").value = entry ? entry.type : "IN";
  $("amount").value = entry ? entry.amount : "";
  $("where").value = entry ? entry.where : "";
  $("note").value = entry ? entry.note : "";
  $("formError").textContent = "";
  const toAllowance = $("where").value.trim().toLowerCase() === "allowance";
  $("toAllowance").checked = toAllowance;
  setLocked($("where"), toAllowance, toAllowance ? "Allowance" : undefined);
  closePlaces();
  showTransferHint();
  $("entryDialog").showModal();
}
function showTransferHint() {
  // A deposit into savings is taken from the allowance; a withdrawal is put into it
  $("toAllowanceText").textContent = $("type").value === "IN" ? "Take this from allowance" : "Put this into allowance";
  $("transferHint").hidden = !isTransfer({ where: $("where").value });
  $("transferHint").textContent = $("type").value === "OUT"
    ? "This will also be added to your allowance."
    : "This will also be taken out of your allowance.";
}
$("where").addEventListener("input", showTransferHint);
$("whereList").addEventListener("click", showTransferHint); // a place picked from the list
// Ticking a box types its word and dims the box so it cannot be used; unticking clears it and brings it back
// Typing or picking the checkbox's word ticks the box by itself, as if it had been clicked
function follow(input, box, word) {
  const sync = () => {
    if (!box.checked && !box.closest(".check").hidden && input.value.trim().toLowerCase() === word.toLowerCase()) {
      box.checked = true;
      box.onchange();
    }
  };
  input.addEventListener("input", sync);
  input.addEventListener("change", sync);
}
function setLocked(input, locked, text) {
  const combo = input.closest(".combo");
  if (text !== undefined) input.value = text; // left alone when no text is given
  input.disabled = locked;
  combo.classList.toggle("locked", locked);
  combo.querySelectorAll("button").forEach((b) => { b.disabled = locked; });
}
// What each side of a Savings <-> Allowance transfer says about it. The two notes are independent: each side describes itself.
const TRANSFER_NOTES = {
  savings: { IN: "Taken from allowance", OUT: "Added to allowance" }, // the entry in Savings: money in or out
  allowance: { IN: "Taken from savings", OUT: "Added to savings" }, // the record in Allowance: money in or out
};

// Ticking the box fills in the note (a note you typed yourself is kept); unticking clears it again
const SAVINGS_AUTO_NOTES = Object.values(TRANSFER_NOTES.savings);
function setAllowanceNote() {
  const note = $("note");
  if (note.value.trim() !== "" && !SAVINGS_AUTO_NOTES.includes(note.value)) return;
  note.value = $("toAllowance").checked ? TRANSFER_NOTES.savings[$("type").value] : "";
}
$("toAllowance").onchange = () => {
  setLocked($("where"), $("toAllowance").checked, $("toAllowance").checked ? "Allowance" : "");
  setAllowanceNote();
  closePlaces();
  showTransferHint();
};
follow($("where"), $("toAllowance"), "Allowance");
$("type").addEventListener("change", () => {
  showTransferHint();
  if ($("toAllowance").checked) setAllowanceNote(); // Deposit and Withdraw have different notes
});
$("addBtn").onclick = () => openEntry(null);
$("closeBtn").onclick = () => $("entryDialog").close();

// ---- A text box with a dropdown of saved places ----
// places() returns the current suggestions; the result closes the list
function placeBox(input, toggle, list, places) {
  let activePlace = -1; // highlighted option when using the arrow keys

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    activePlace = -1;
  }

  function pickPlace(place) {
    input.value = place;
    close();
    input.dispatchEvent(new Event("change")); // lets a checkbox that goes with this word notice it
  }

  // filter is empty when opening, so every saved place shows
  function open(filter = "") {
    const matches = places().filter((p) => p.toLowerCase().includes(filter.trim().toLowerCase()));
    if (!matches.length) return close();
    list.replaceChildren(...matches.map((place) => {
      const item = document.createElement("li");
      item.setAttribute("role", "option");
      item.textContent = place;
      item.onmousedown = (event) => event.preventDefault(); // keep the cursor in the box
      item.onclick = () => pickPlace(place);
      return item;
    }));
    activePlace = -1;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  input.onclick = () => open();
  input.oninput = () => open(input.value);
  input.onblur = close;
  toggle.onmousedown = (event) => event.preventDefault();
  toggle.onclick = () => {
    if (!list.hidden) return close();
    input.focus();
    open();
  };
  input.onkeydown = (event) => {
    const isOpen = !list.hidden;
    const items = [...list.children];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) return open();
      const step = event.key === "ArrowDown" ? 1 : -1;
      activePlace = activePlace < 0 && step < 0 ? items.length - 1 : (activePlace + step + items.length) % items.length;
      items.forEach((item, i) => item.setAttribute("aria-selected", String(i === activePlace)));
      items[activePlace].scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && isOpen && activePlace >= 0) {
      event.preventDefault();
      pickPlace(items[activePlace].textContent);
    } else if (event.key === "Escape" && isOpen) {
      event.preventDefault(); // close the list, not the whole pop-up
      close();
    } else if (event.key === "Tab") {
      close();
    }
  };
  return close;
}

// Each saved name once, ignoring capital letters (first spelling wins)
function uniquePlaces(names) {
  const found = new Map(names.map((n) => n.trim()).filter(Boolean).reverse().map((n) => [n.toLowerCase(), n]));
  return [...found.values()].sort((a, b) => a.localeCompare(b));
}

const closePlaces = placeBox($("where"), $("whereToggle"), $("whereList"),
  () => uniquePlaces([...data.entries.map((e) => e.where), "Allowance"]));
const closeAllowPlaces = placeBox($("allowFor"), $("allowForToggle"), $("allowList"),
  () => uniquePlaces(data.allowance.flatMap((p) => p.transactions.map((m) => m.what))));

$("entryForm").onsubmit = async (event) => {
  event.preventDefault();
  const entry = {
    date: $("date").value,
    type: $("type").value,
    amount: Number($("amount").value),
    where: $("where").value.trim(),
    note: $("note").value.trim(),
  };
  const change = (d) => {
    let saved = entry;
    if (editing) changeItem("entries", editing, (list, i) => (saved = list[i] = { ...entry, link: list[i].link, billPay: list[i].billPay, debtPay: list[i].debtPay, creditPay: list[i].creditPay }))(d);
    else d.entries.push(entry);
    syncTransfer(d, saved);
  };
  if (await save(change, editing ? null : { rows: "#rows tr", message: "New entry added" })) $("entryDialog").close();
  else $("formError").textContent = $("status").textContent; // the page behind is covered
};

// ---- Replace each <select> with a dropdown that looks like "Where" ----
// The hidden <select> still holds the options and the value.
function styleSelect(select, label) {
  const wrap = document.createElement("div");
  wrap.className = "combo";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pick";
  button.setAttribute("aria-haspopup", "listbox");
  const list = document.createElement("ul");
  list.className = "listbox";
  list.setAttribute("role", "listbox");
  list.hidden = true;
  select.before(wrap);
  wrap.append(select, button, list);
  select.hidden = true;
  let active = 0;

  const refresh = () => {
    const chosen = select.options[select.selectedIndex];
    button.textContent = chosen ? chosen.text : "";
    button.setAttribute("aria-label", label + ": " + button.textContent);
  };
  const close = () => {
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  const highlight = (index) => {
    active = (index + select.options.length) % select.options.length;
    [...list.children].forEach((item, i) => item.setAttribute("aria-selected", String(i === active)));
    list.children[active].scrollIntoView({ block: "nearest" });
  };
  const choose = (index) => {
    select.selectedIndex = index;
    refresh();
    close();
    select.dispatchEvent(new Event("change"));
  };
  const open = () => {
    if (!select.options.length) return;
    list.replaceChildren(...[...select.options].map((option, i) => {
      const item = document.createElement("li");
      item.setAttribute("role", "option");
      item.textContent = option.text;
      item.onmousedown = (event) => event.preventDefault();
      item.onclick = () => choose(i);
      return item;
    }));
    list.hidden = false;
    button.setAttribute("aria-expanded", "true");
    highlight(select.selectedIndex);
  };

  button.onclick = () => {
    button.focus();
    if (list.hidden) open();
    else close();
  };
  button.onblur = close;
  button.onkeydown = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) open();
      else highlight(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if ((event.key === "Enter" || event.key === " ") && !list.hidden) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape" && !list.hidden) {
      event.preventDefault(); // close the list, not the whole pop-up
      close();
    } else if (event.key === "Tab") {
      close();
    }
  };

  // Keep the button text right when the code changes the options or value
  const native = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  Object.defineProperty(select, "value", {
    get: () => native.get.call(select),
    set: (value) => { native.set.call(select, value); refresh(); },
  });
  new MutationObserver(refresh).observe(select, { childList: true });
  refresh();
}

styleSelect($("type"), "Type");
styleSelect($("theme"), "Theme");
styleSelect($("currency"), "Currency");
styleSelect($("dateFormat"), "Date display");

// ---- Sidebar ----
const VIEWS = { overview: "Overview", savings: "Savings Tracker", allowance: "Allowance Tracker", budget: "Budget Tracker", bills: "Bills Tracker", debt: "Debt Tracker", credit: "Credit Tracker" };
let currentView = null;

function showView(name) {
  if (!Object.hasOwn(VIEWS, name)) name = "overview";
  if (name !== currentView) { // leaving a panel brings it back to its main list, not its archive
    showArchived = debtArchived = allowArchived = expenseArchived = billsArchived = creditArchived = false;
    archiveMonth = "";
    if (loaded) render();
  }
  currentView = name;
  for (const key of Object.keys(VIEWS)) $("view-" + key).hidden = key !== name;
  $("viewTitle").textContent = VIEWS[name];
  document.querySelectorAll(".sidebar button[data-view]").forEach((b) =>
    b.toggleAttribute("aria-current", b.dataset.view === name));
  history.replaceState(null, "", "#" + name); // stays on this page after a reload
  sizePeriods();
}
document.querySelectorAll(".sidebar button[data-view]").forEach((b) => (b.onclick = () => showView(b.dataset.view)));

// The sidebar can shrink to icons only; the choice is kept with the other preferences
const tight = matchMedia("(min-width: 761px) and (max-width: 1480px)"); // too narrow to fit the full sidebar beside the content
tight.onchange = () => showSidebar();
function showSidebar() {
  const layout = document.querySelector(".layout");
  layout.classList.toggle("tight", tight.matches);
  const narrow = slim || tight.matches; // a narrow window shows icons only, without changing the saved choice
  layout.classList.toggle("slim", narrow);
  $("slimBtn").setAttribute("aria-pressed", String(slim));
  $("slimBtn").setAttribute("aria-label", slim ? "Expand the sidebar" : "Collapse the sidebar");
  document.querySelectorAll(".sidebar button").forEach((b) => {
    if (narrow) b.title = [...b.querySelectorAll(".nav-text > *")].map((s) => s.textContent).filter(Boolean).join(" — ");
    else b.removeAttribute("title");
  });
}
$("slimBtn").onclick = () => {
  slim = !slim;
  try { localStorage.setItem("slim", slim ? "1" : "0"); } catch {}
  savePreferences();
  showSidebar();
};
showSidebar();

// ---- Shared list helpers ----
// Change or remove one item, found by its exact content
// owner picks the object holding the list (the whole database unless it is inside a month's budget)
function changeItem(listName, key, apply, owner = (d) => d) {
  return (d) => {
    const list = owner(d)[listName];
    const i = list.findIndex((x) => JSON.stringify(x) === key);
    if (i === -1) throw new Error("That entry changed. Reload the page.");
    apply(list, i);
  };
}

// ---- Moving money between savings and the allowance bank ----
// A savings entry where "Where" is Allowance and a record in an allowance period are one transfer:
// a withdrawal adds to the bank, a deposit takes from it. Both carry the same "link", and
// syncTransfer rebuilds the allowance side after every savings change.
const isTransfer = (e) => !e.archived && e.where.trim().toLowerCase() === "allowance";
const newLink = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// The period covering the date, or else the newest one
function transferPeriod(d, date) {
  const open = d.allowance.filter((p) => !p.archived);
  const found = open.find((p) => p.start <= date && date <= p.end) ||
    open.reduce((newest, p) => (!newest || p.start >= newest.start ? p : newest), null);
  if (!found) throw new Error("Create an allowance period first.");
  return found;
}

function syncTransfer(d, entry) {
  let added = Date.now();
  if (entry.link) {
    d.allowance.forEach((p) => (p.transactions = p.transactions.filter((m) => {
      if (m.link === entry.link) added = m.added || added; // the rebuilt record keeps its place in the lists
      return m.link !== entry.link;
    })));
  }
  if (!isTransfer(entry)) return delete entry.link;
  entry.link = entry.link || newLink();
  transferPeriod(d, entry.date).transactions.push({ date: entry.date, type: entry.type === "OUT" ? "IN" : "OUT",
    amount: entry.amount, what: "Savings", note: TRANSFER_NOTES.allowance[entry.type === "OUT" ? "IN" : "OUT"], link: entry.link, added });
}

function addRow(body, values) { // body is the id of a table body, or the table body itself
  const row = (typeof body === "string" ? $(body) : body).insertRow();
  values.forEach((value) => (row.insertCell().textContent = value));
  const cell = row.insertCell();
  cell.className = "row-actions";
  return { row, cell };
}

// Archive for active items; Unarchive and Delete for archived ones
function archiveButtons(listName, item, summary, owner) {
  const key = JSON.stringify(item);
  const change = (apply) => changeItem(listName, key, apply, owner);
  if (!item.archived) {
    return [actionButton("Archive", "small", () => ask("Archive entry?",
      summary + " will be hidden and left out of the totals.", "Archive", false,
      change((list, i) => (list[i].archived = true))))];
  }
  return [
    actionButton("Unarchive", "small", () => ask("Unarchive entry?",
      summary + " will return to the list and totals.", "Unarchive", false,
      change((list, i) => delete list[i].archived))),
    actionButton("Delete", "small delete", () => ask("Delete permanently?",
      summary + " will be deleted. This cannot be undone.", "Delete", true,
      change((list, i) => list.splice(i, 1)))),
  ];
}

function listHeader(list, archived, titleId, title, toggleId, addId) {
  $(titleId).textContent = archived ? "Archived" : title;
  $(toggleId).textContent = archived ? "Back" : "Archived (" + list.filter((x) => x.archived).length + ")";
  $(addId).hidden = archived;
}

// ---- Debt ----
const paidCents = (debt) => debt.payments.reduce((sum, p) => sum + toCents(p.amount), 0);
const leftCents = (debt) => toCents(debt.amount) - paidCents(debt);
const debtSummary = (d) => (d.type === "OWE" ? "Your debt to " + d.person : d.person + "'s debt to you") +
  " (" + moneyText(Number(d.amount)) + ")";
let editingDebt = null;
let payingDebt = null;

function renderDebts() {
  const total = (type) => data.debts.filter((d) => !d.archived && d.type === type)
    .reduce((sum, d) => sum + Math.max(0, leftCents(d)), 0) / 100;
  $("totalOwe").textContent = moneyText(total("OWE"));
  $("totalOwed").textContent = moneyText(total("OWED"));
  const open = (type) => data.debts.filter((d) => !d.archived && d.type === type && leftCents(d) > 0);
  const note = (type) => {
    const list = open(type);
    const late = list.filter((d) => d.due && d.due < todayText()).length;
    return list.length ? count(list.length, "debt") + (late ? ", " + late + " overdue" : "") : "No debts";
  };
  cardNote("totalOwe", "red", note("OWE"));
  cardNote("totalOwed", "green", note("OWED"));
  listHeader(data.debts, debtArchived, "debtTitle", "Debts", "debtToggle", "addDebtBtn");

  $("debtRows").replaceChildren();
  $("paidRows").replaceChildren();
  $("paidSection").hidden = debtArchived; // the archive is a single list
  const shown = data.debts.filter((d) => Boolean(d.archived) === debtArchived).reverse(); // newest added on top
  shown.filter((d) => leftCents(d) > 0 || debtArchived).forEach((d) => debtRow($("debtRows"), d));
  // Fully paid: the one that was paid off most recently comes first; the last few here, the rest in View all
  const paid = paidDebts();
  paid.slice(0, RECENT).forEach((d) => debtRow($("paidRows"), d));
  $("paidAllBtn").hidden = debtArchived || paid.length <= RECENT;
  $("paidAllBtn").textContent = "View all (" + paid.length + ")";
}

const paidDebts = () => {
  const lastPaid = (d) => d.payments.reduce((latest, p) => (p.date > latest ? p.date : latest), "");
  return data.debts.filter((d) => !d.archived && leftCents(d) <= 0).reverse().sort((a, b) => lastPaid(b).localeCompare(lastPaid(a)));
};

$("paidAllBtn").onclick = () => openAll({
  title: "Fully paid", columns: ["Date borrowed", "Type", "Person", "Amount", "Note", ""],
  items: paidDebts, types: [["OWE", "I owe"], ["OWED", "Owes me"]],
  date: (d) => d.date, amount: (d) => Number(d.amount), type: (d) => d.type, place: (d) => d.person, placeLabel: "People",
  text: (d) => [d.date, d.type === "OWE" ? "i owe" : "owes me", d.person, d.amount, d.note].join(" "),
  build: debtRow,
});

// One debt in a table: the open list, the Fully paid list, the archive or the View all pop-up
function debtRow(tbody, d) {
  const left = leftCents(d);
  const overdue = left > 0 && d.due !== "" && d.due < todayText();
  const paid = left <= 0 && !debtArchived; // listed under "Fully paid"
  const { row, cell } = addRow(tbody, [
    paid ? showDate(d.date) : d.due ? showDate(d.due) + (overdue ? " (overdue)" : "") : "No due date",
    d.type === "OWE" ? "I owe" : "Owes me", d.person,
    moneyText(Number(d.amount)), ...(paid ? [] : [left > 0 ? (d.type === "OWE" ? "−" : "+") + moneyText(left / 100) : "Paid", ""]), d.note || ""]);
  row.cells[3].className = "debt-amount";
  wrapText(row.cells[2], "name-cell");
  wrapText(row.cells[paid ? 4 : 6], "note-cell");
  if (!paid) {
    row.cells[4].className = left <= 0 ? "debt-paid" : d.type === "OWE" ? "debt-left" : "debt-coming";
    const total = toCents(d.amount);
    const repaid = Math.max(0, Math.min(total, total - left));
    const usage = make("div", "usage");
    const bar = document.createElement("progress");
    bar.max = Math.max(total, 1);
    bar.value = repaid;
    usage.append(bar, make("small", "", Math.floor((repaid / Math.max(total, 1)) * 100) + "%"));
    row.cells[5].append(usage);
    if (left > 0) addDueMark(row.cells[0], d.due);
  }
  if (overdue) row.className = "overdue";
  cell.append(actionButton(left > 0 && !d.archived ? "Pay" : "Payments", "small", () => openPayments(d)));
  if (!d.archived) cell.append(actionButton("Edit", "small", () => openDebt(d)));
  cell.append(...archiveButtons("debts", d, debtSummary(d)));
}

function openDebt(debt) {
  editingDebt = debt ? JSON.stringify(debt) : null;
  $("debtFormTitle").textContent = debt ? "Edit debt" : "Add debt";
  $("debtSubmit").textContent = debt ? "Save changes" : "Add";
  $("debtType").value = debt ? debt.type : "OWE";
  $("debtPerson").value = debt ? debt.person : "";
  $("debtAmount").value = debt ? debt.amount : "";
  $("debtDate").value = debt ? debt.date : todayText();
  $("debtDue").value = debt ? debt.due : "";
  $("debtNote").value = debt ? debt.note || "" : "";
  $("debtError").textContent = "";
  $("debtDialog").showModal();
}

$("debtForm").onsubmit = async (event) => {
  event.preventDefault();
  const fields = {
    type: $("debtType").value, person: $("debtPerson").value.trim(), amount: Number($("debtAmount").value),
    date: $("debtDate").value, due: $("debtDue").value, note: $("debtNote").value.trim(),
  };
  const fail = (message) => ($("debtError").textContent = message);
  if (fields.due && fields.due < fields.date) return fail("The due date is before the date borrowed.");
  const previous = editingDebt ? JSON.parse(editingDebt) : null;
  if (previous && toCents(fields.amount) < paidCents(previous)) {
    return fail("The amount is less than what is already paid (" + moneyText(paidCents(previous) / 100) + ").");
  }
  const change = previous
    ? changeItem("debts", editingDebt, (list, i) => (list[i] = { ...list[i], ...fields }))
    : (d) => d.debts.push({ ...fields, payments: [] });
  if (await save(change, previous ? null : { rows: "#debtRows tr", message: "New debt added" })) $("debtDialog").close();
  else fail($("status").textContent);
};

function openPayments(debt) {
  payingDebt = JSON.stringify(debt);
  const left = leftCents(debt);
  $("payInfo").textContent = debtSummary(debt) + ". Remaining: " + moneyText(Math.max(0, left) / 100);
  $("payForm").hidden = left <= 0 || Boolean(debt.archived); // archived: history only
  $("payAmount").value = "";
  $("payAmount").max = (left / 100).toFixed(2); // cannot pay more than what is left
  $("payDate").value = todayText();
  $("payNote").value = "";
  $("payFromSavings").checked = false;
  // paying a debt takes money out of savings; being paid back puts it in
  $("payFromSavingsText").textContent = debt.type === "OWE" ? "Take this from savings" : "Put this into savings";
  savingsNote = debt.type === "OWE" ? "Subtracted from savings" : "Added to savings";
  $("payError").textContent = "";
  $("payList").replaceChildren(...debt.payments.map((p, index) => {
    const item = document.createElement("li");
    const text = moneyText(Number(p.amount)) + " on " + showDate(p.date);
    const info = document.createElement("div");
    info.append(make("b", "", moneyText(Number(p.amount))), " on " + showDate(p.date));
    if (p.note) {
      const note = document.createElement("small");
      note.textContent = p.note;
      info.append(note);
    }
    item.append(info);
    if (!debt.archived) item.append(actionButton("Remove", "small delete", () => {
      const position = data.debts.findIndex((x) => JSON.stringify(x) === payingDebt);
      ask("Remove payment?", "The payment of " + text + " will be removed." + (p.entry ? " Its entry in Savings is archived too." : ""), "Remove", true,
        (d) => {
          let removed;
          changeItem("debts", payingDebt, (list, i) => { [removed] = list[i].payments.splice(index, 1); })(d);
          const taken = removed.entry && d.entries.find((e) => e.debtPay === removed.entry);
          if (taken) {
            taken.archived = true;
            delete taken.debtPay;
          }
        },
        () => openPayments(data.debts[position])); // refresh the list underneath
    }));
    return item;
  }).reverse()); // newest payment on top
  if (!debt.payments.length) $("payList").append(make("li", "muted", "No payments yet."));
  if (!$("payDialog").open) $("payDialog").showModal();
}

// Ticking the box writes a note saying so (which also goes to the savings entry); unticking removes it if it was left as it was
let savingsNote = "";
$("payFromSavings").onchange = () => {
  if ($("payFromSavings").checked) {
    if (!$("payNote").value.trim()) $("payNote").value = savingsNote;
  } else if ($("payNote").value === savingsNote) $("payNote").value = "";
};

$("payForm").onsubmit = async (event) => {
  event.preventDefault();
  const payment = { date: $("payDate").value, amount: Number($("payAmount").value), note: $("payNote").value.trim() };
  const fromSavings = $("payFromSavings").checked;
  const change = (d) => {
    changeItem("debts", payingDebt, (list, i) => {
      if (fromSavings) { // also an entry in Savings, tied to this payment so removing it takes the entry back
        payment.entry = newLink();
        d.entries.push({ date: payment.date, type: list[i].type === "OWE" ? "OUT" : "IN", amount: payment.amount, where: "Debt",
          note: list[i].note || "", debtPay: payment.entry }); // the debt's own note
      }
      list[i].payments.push(payment);
    })(d);
  };
  if (await save(change)) $("payDialog").close();
  else $("payError").textContent = $("status").textContent;
};

// ---- Credit: cards with a limit, an outstanding balance, purchases (with tax and other extras) and payments ----
let editingCredit = null; // the card being edited, as JSON
let creditTarget = null; // the card getting a purchase or a payment, or shown in History
// An extra is a percentage of the purchase amount or a fixed amount; a negative one is a discount
// The value is a number or a formula; as a percentage it is taken of the amount, otherwise it is an amount of money
const extraCents = (c, x) => {
  const v = safeFormula(String(x.value), Number(c.amount));
  return x.mode === "percent" ? Math.round(toCents(c.amount) * v / 100) : toCents(v);
};

// A formula may use numbers, + - * / ( ), a % after a number, and the word "amount" for the purchase amount, e.g. (amount + 5) * 12%
function evalFormula(text, amount) {
  const src = String(text).replace(/[\s₱$,]/g, "").replace(/[×x]/gi, "*").replace(/÷/g, "/").toLowerCase();
  let pos = 0;
  const fail = () => { throw new Error("Cannot read that formula"); };
  const number = () => {
    const m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(pos));
    if (m) { pos += m[0].length; return Number(m[0]); }
    if (src.startsWith("amount", pos)) { pos += 6; return amount; }
    return fail();
  };
  const factor = () => {
    if (src[pos] === "-") { pos++; return -factor(); }
    if (src[pos] === "+") { pos++; return factor(); }
    let v;
    if (src[pos] === "(") { pos++; v = expr(); if (src[pos++] !== ")") fail(); } else v = number();
    while (src[pos] === "%") { pos++; v /= 100; }
    return v;
  };
  const term = () => {
    let v = factor();
    while (src[pos] === "*" || src[pos] === "/") { const op = src[pos++]; const r = factor(); v = op === "*" ? v * r : v / r; }
    return v;
  };
  const expr = () => {
    let v = term();
    while (src[pos] === "+" || src[pos] === "-") { const op = src[pos++]; const r = term(); v = op === "+" ? v + r : v - r; }
    return v;
  };
  const result = expr();
  if (pos !== src.length || !Number.isFinite(result)) fail();
  return result;
}
const safeFormula = (text, amount) => { try { return evalFormula(text, amount); } catch { return NaN; } };
const extrasCents = (c) => c.extras.reduce((sum, x) => sum + extraCents(c, x), 0);
const chargeCents = (c) => toCents(c.amount) + extrasCents(c);
const creditSpent = (k) => k.charges.reduce((sum, c) => sum + chargeCents(c), 0);
const creditPaid = (k) => k.payments.reduce((sum, p) => sum + toCents(p.amount), 0);
const creditOwed = (k) => creditSpent(k) - creditPaid(k);
// Tax and other extras do not use up the limit: only the amounts you enter count against it, and payments clear the extras first
const creditUsed = (k) => Math.max(0, Math.min(creditOwed(k), k.charges.reduce((sum, x) => sum + toCents(x.amount), 0)));
const creditSummary = (k) => k.name + " (limit " + moneyText(Number(k.limit)) + ")";

function renderCredit() {
  const live = data.credit.filter((k) => !k.archived);
  const limit = live.reduce((sum, k) => sum + toCents(k.limit), 0);
  const owed = live.reduce((sum, k) => sum + creditOwed(k), 0);
  $("creditLimit").textContent = signed(limit);
  $("creditOwed").textContent = signed(owed);
  const used = live.reduce((sum, k) => sum + creditUsed(k), 0);
  $("creditLeft").textContent = signed(limit - used);
  cardNote("creditLimit", "green", live.length ? count(live.length, "card") : "No cards yet");
  cardNote("creditOwed", "red", limit ? Math.floor((Math.max(0, owed) / limit) * 100) + "% of the limit used" : "Nothing owed");
  cardNote("creditLeft", limit - used < 0 ? "red" : "green", limit - used < 0 ? "Over the limit" : "Still available to spend");
  listHeader(data.credit, creditArchived, "creditTitle", "Credit", "creditToggle", "addCreditBtn");
  const boxes = data.credit.filter((k) => Boolean(k.archived) === creditArchived).reverse().map(creditBox); // newest added first
  $("creditBoxes").replaceChildren(...boxes);
  if (!boxes.length) $("creditBoxes").append(make("p", "muted", creditArchived ? "Nothing archived." : "No cards yet."));
}

// Purchases and payments together, the latest first
const creditActivity = (k) => [
  ...k.charges.map((x, index) => ({ kind: "charge", index, date: x.date, added: x.added || 0, label: x.what, part: 0, cents: toCents(x.amount), item: x })),
  ...k.charges.flatMap((x, index) => (x.extras.length ? [{ kind: "extras", index, date: x.date, added: x.added || 0, label: "Extras", part: 1, cents: extrasCents(x), item: x }] : [])),
  ...k.payments.map((x, index) => ({ kind: "payment", index, date: x.date, added: x.added || 0, label: "Payment", part: 0, cents: -toCents(x.amount), item: x })),
  ...(k.increases || []).map((x, index) => ({ kind: "limit", index, date: x.date, added: x.added || 0, label: "Limit raised", part: 0, cents: 0, item: x })),
].sort((a, b) => b.date.localeCompare(a.date) || b.added - a.added || (a.kind === b.kind ? b.index - a.index : 0) || b.part - a.part);

// Billing: a statement on the same day every month, due a set number of days later
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
// The statement a purchase lands on is the first billing date on or after it, and it is due dueDays later
function statementDue(k, date) {
  const [y, m, d] = date.split("-").map(Number);
  const billingIn = (year, month) => Math.min(k.billingDay, new Date(year, month, 0).getDate()); // month is 1-12
  const later = d > billingIn(y, m); // bought after this month's billing date: it is on next month's statement
  const [by, bm] = later ? (m === 12 ? [y + 1, 1] : [y, m + 1]) : [y, m];
  return dateText(new Date(by, bm - 1, billingIn(by, bm) + k.dueDays));
}
// When the oldest statement that is not fully paid is due ("" when nothing is owed). Payments go to the oldest statement first.
function creditDueDate(k) {
  if (!k.billingDay) return "";
  const statements = new Map();
  for (const c of k.charges) {
    const due = statementDue(k, c.date);
    statements.set(due, (statements.get(due) || 0) + chargeCents(c));
  }
  let paid = creditPaid(k);
  for (const due of [...statements.keys()].sort()) {
    if (statements.get(due) > paid) return due;
    paid -= statements.get(due);
  }
  return "";
}
const creditUrgent = (k, today = todayText()) => {
  const due = !k.archived && creditDueDate(k);
  return Boolean(due) && daysUntil(due, today) <= DUE_SOON_DAYS;
};

function creditBox(k) {
  const owed = creditOwed(k), limit = toCents(k.limit), inUse = creditUsed(k);
  const box = make("article", "card credit-box");
  const top = make("div", "credit-top");
  const title = make("div", "credit-title");
  title.append(make("h3", "", k.name), make("small", "muted", k.note || ""));
  if (k.billingDay) {
    const due = creditDueDate(k);
    const next = make("small", "muted", due ? "Next due " + showDate(due) + (due < todayText() ? " (overdue)" : "") : "Nothing due");
    if (creditUrgent(k)) addDueMark(next, due);
    title.append(make("small", "muted", "Billed on the " + ordinal(k.billingDay) + ", due " + (k.dueDays === 0 ? "the same day" : k.dueDays + (k.dueDays === 1 ? " day" : " days") + " later")), next);
  }
  top.append(title, creditMenu(k));
  const figures = make("div", "credit-figures");
  figures.append(make("span", "muted", "Available"), make("strong", limit - inUse < 0 ? "money-out" : "money-in", signed(limit - inUse)));
  const used = limit ? Math.floor((inUse / limit) * 100) : 0;
  const bar = meter("Limit " + signed(limit), inUse, limit, used + "% used" + (limit - inUse < 0 ? " · over by " + signed(inUse - limit) : ""));
  const outstanding = make("div", "credit-outstanding");
  outstanding.append(make("small", "muted", "Outstanding"), make("strong", owed > 0 ? "money-out" : "money-in", signed(owed)));
  const actions = make("div", "credit-actions");
  if (!k.archived) actions.append(actionButton("Purchase", "small", () => openCharge(k)), actionButton("Pay", "small", () => openCreditPay(k)));
  actions.append(actionButton("History", "small", () => openCreditHistory(k)));
  if (!k.archived) actions.append(actionButton("Increase limit", "small", () => openLimit(k)));
  box.append(top, figures, bar, outstanding, actions);
  return box;
}

// The cog in the corner of a card: edit it, set its extras, archive it
function creditMenu(k) {
  const wrap = make("div", "credit-menu");
  const cog = actionButton("", "small icon cog", () => { list.hidden = !list.hidden; });
  cog.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  cog.title = "Card settings";
  cog.setAttribute("aria-label", "Card settings");
  const list = make("div", "menu-list");
  list.hidden = true;
  const key = JSON.stringify(k);
  const item = (text, danger, onclick) => {
    const btn = actionButton(text, "menu-item" + (danger ? " delete" : ""), () => { list.hidden = true; onclick(); });
    list.append(btn);
  };
  const change = (apply) => changeItem("credit", key, apply);
  if (!k.archived) {
    item("Edit card", false, () => openCredit(k));
    item("Extras (tax, fees)", false, () => openExtras(k));
    item("Archive card", false, () => ask("Archive card?", creditSummary(k) + " will be hidden and left out of the totals.", "Archive", false, change((l, i) => (l[i].archived = true))));
  } else {
    item("Unarchive card", false, () => ask("Unarchive card?", creditSummary(k) + " will return to the list and totals.", "Unarchive", false, change((l, i) => delete l[i].archived)));
    item("Delete permanently", true, () => ask("Delete permanently?", creditSummary(k) + " will be deleted. This cannot be undone.", "Delete", true, change((l, i) => l.splice(i, 1))));
  }
  wrap.append(cog, list);
  return wrap;
}
document.addEventListener("click", (event) => { // a click anywhere else closes an open card menu
  document.querySelectorAll(".menu-list:not([hidden])").forEach((list) => { if (!list.parentElement.contains(event.target)) list.hidden = true; });
});

// -- Raising the limit; it is written into the card's history --
function openLimit(card) {
  creditTarget = JSON.stringify(card);
  $("limitInfo").textContent = card.name + ", current limit " + signed(toCents(card.limit));
  $("limitAmount").value = "";
  $("limitDate").value = todayText();
  $("limitError").textContent = "";
  $("limitDialog").showModal();
}
$("limitAmount").oninput = () => {
  const card = JSON.parse(creditTarget), more = toCents(Number($("limitAmount").value) || 0);
  $("limitPreview").textContent = more > 0 ? "New limit: " + signed(toCents(card.limit) + more) : "";
};
$("limitForm").onsubmit = async (event) => {
  event.preventDefault();
  const amount = Number($("limitAmount").value);
  const date = $("limitDate").value;
  const change = changeItem("credit", creditTarget, (list, i) => {
    const from = Number(list[i].limit);
    list[i].increases = [...(list[i].increases || []), { date, amount, from, to: (toCents(from) + toCents(amount)) / 100, added: Date.now() }];
    list[i].limit = (toCents(from) + toCents(amount)) / 100;
  });
  if (await save(change)) $("limitDialog").close();
  else $("limitError").textContent = $("status").textContent;
};

function openCredit(card) {
  editingCredit = card ? JSON.stringify(card) : null;
  $("creditFormTitle").textContent = card ? "Edit card" : "Add card";
  $("creditSubmit").textContent = card ? "Save changes" : "Add";
  $("creditName").value = card ? card.name : "";
  $("creditLimitInput").value = card ? card.limit : "";
  $("creditLimitInput").hidden = Boolean(card); // an existing card gets a higher limit with "Increase limit"
  $("creditLimitInput").required = !card;
  $("creditBilling").value = card && card.billingDay ? card.billingDay : "";
  $("creditDueDays").value = card && card.billingDay ? card.dueDays : "";
  $("creditNote").value = card ? card.note || "" : "";
  $("creditError").textContent = "";
  $("creditDialog").showModal();
}

$("creditForm").onsubmit = async (event) => {
  event.preventDefault();
  const fields = { name: $("creditName").value.trim(), limit: editingCredit ? JSON.parse(editingCredit).limit : Number($("creditLimitInput").value), note: $("creditNote").value.trim() };
  const fail = (message) => ($("creditError").textContent = message);
  const billing = $("creditBilling").value.trim(), dueDays = $("creditDueDays").value.trim();
  if ((billing === "") !== (dueDays === "")) return fail("Fill in both the billing date and the due date, or leave both empty.");
  if (billing !== "") {
    if (!Number.isInteger(Number(billing)) || Number(billing) < 1 || Number(billing) > 31) return fail("The billing date is a day of the month, from 1 to 31.");
    if (!Number.isInteger(Number(dueDays)) || Number(dueDays) < 0 || Number(dueDays) > 365) return fail("The due date is a whole number of days after billing, from 0 to 365.");
  }
  fields.billingDay = billing === "" ? undefined : Number(billing); // left out of the file when empty
  fields.dueDays = billing === "" ? undefined : Number(dueDays);
  const previous = editingCredit ? JSON.parse(editingCredit) : null;
  const change = previous
    ? changeItem("credit", editingCredit, (list, i) => (list[i] = { ...list[i], ...fields }))
    : (d) => d.credit.push({ ...fields, charges: [], payments: [] });
  if (await save(change, previous ? null : { rows: "#creditBoxes .credit-box", message: "New card added" })) $("creditDialog").close();
  else fail($("status").textContent);
};

// -- A purchase: the amount plus any extras (tax, fees, tips, discounts) --
const EXTRA_NAMES = ["Tax", "Service fee", "Tip", "Shipping", "Interest", "Discount"];
const asValue = (text) => (text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : text.trim()); // plain numbers are stored as numbers
function addExtraRow(extra = { label: "", mode: "percent", value: "" }, box = $("cardExtraRows"), changed = () => {}) {
  const row = make("div", "extra-row");
  row.dataset.mode = extra.mode === "percent" ? "percent" : "fixed";
  const name = make("div", "combo");
  const label = document.createElement("input");
  label.className = "x-label";
  label.setAttribute("role", "combobox");
  label.setAttribute("aria-label", "Extra name");
  label.setAttribute("aria-expanded", "false");
  label.setAttribute("aria-autocomplete", "list");
  label.autocomplete = "off";
  label.placeholder = "Name, e.g. Tax";
  label.value = extra.label;
  const toggle = make("button", "combo-toggle");
  toggle.type = "button";
  toggle.tabIndex = -1;
  toggle.setAttribute("aria-label", "Show saved names");
  const names = make("ul", "listbox");
  names.setAttribute("role", "listbox");
  names.hidden = true;
  name.append(label, toggle, names);
  placeBox(label, toggle, names, () => uniquePlaces([...EXTRA_NAMES, ...data.credit.flatMap((k) => cardExtras(k).map((x) => x.label))]));
  label.addEventListener("change", changed); // picking a name from the list
  const value = document.createElement("input");
  value.className = "x-value";
  value.setAttribute("aria-label", "Extra value");
  value.value = extra.value;
  const seg = make("div", "seg");
  const buttons = [["percent", "Percent %"], ["fixed", "Amount"]].map(([mode, text]) => {
    const btn = actionButton(text, "small", () => { row.dataset.mode = mode; paint(); changed(); });
    btn.dataset.pick = mode;
    return btn;
  });
  const paint = () => {
    buttons.forEach((btn) => btn.setAttribute("aria-pressed", String(btn.dataset.pick === row.dataset.mode)));
    value.placeholder = row.dataset.mode === "percent" ? "12" : "5";
  };
  seg.append(...buttons);
  paint();
  const remove = actionButton("✕", "small delete", () => { row.remove(); changed(); });
  remove.setAttribute("aria-label", "Remove this extra");
  row.append(name, seg, value, remove);
  row.addEventListener("input", changed);
  box.append(row);
}

const readExtras = (box) => [...box.children].map((row) => ({
  label: row.querySelector(".x-label").value.trim(), mode: row.dataset.mode, value: row.querySelector(".x-value").value.trim(),
})).filter((x) => x.label || x.value !== "");

// What the card's extras add to an amount, line by line
const cardExtras = (card) => card.extras || [];
function updateChargeTotal() {
  const card = JSON.parse(creditTarget);
  const draft = { amount: Number($("chargeAmount").value) || 0, extras: cardExtras(card) };
  const total = chargeCents(draft);
  const left = toCents(card.limit) - creditUsed(card), over = toCents(draft.amount) - left;
  $("chargeTotal").textContent = "Total " + signed(total) + (draft.extras.length ? " (" + signed(total - toCents(draft.amount)) + " in extras)" : "") +
    ". " + (over > 0 ? "That is " + signed(over) + " more than the " + signed(left) + " available." : signed(left - toCents(draft.amount)) + " would still be available.");
  $("chargeTotal").className = "charge-total" + (over > 0 ? " negative" : "");
}

function openCharge(card) {
  creditTarget = JSON.stringify(card);
  $("chargeInfo").textContent = card.name + ", " + signed(toCents(card.limit) - creditUsed(card)) + " available" +
    (cardExtras(card).length ? ". Extras added automatically: " + cardExtras(card).map((x) => x.label + " " + (x.mode === "percent" ? "(" + x.value + "%)" : "(" + x.value + ")")).join(", ") : ". No extras set on this card.");
  $("chargeWhat").value = "";
  $("chargeAmount").value = "";
  $("chargeDate").value = todayText();
  $("chargeNote").value = "";
  $("chargeError").textContent = "";
  updateChargeTotal();
  $("chargeDialog").showModal();
}

$("chargeAmount").addEventListener("input", updateChargeTotal);

$("chargeForm").onsubmit = async (event) => {
  event.preventDefault();
  const fail = (message) => ($("chargeError").textContent = message);
  const card = JSON.parse(creditTarget);
  const charge = {
    date: $("chargeDate").value, what: $("chargeWhat").value.trim(), amount: Number($("chargeAmount").value),
    extras: cardExtras(card), note: $("chargeNote").value.trim(), added: Date.now(), // the card's extras are applied automatically
  };
  const left = toCents(card.limit) - creditUsed(card);
  if (chargeCents(charge) <= 0) return fail("The total must be more than zero.");
  if (toCents(charge.amount) > left) return fail("That purchase is " + signed(toCents(charge.amount)) + ", but only " + signed(left) + " is available on this card.");
  const change = changeItem("credit", creditTarget, (list, i) => {
    if (toCents(charge.amount) > toCents(list[i].limit) - creditUsed(list[i])) throw new Error("That goes over the limit.");
    list[i].charges.push(charge);
  });
  if (await save(change, { rows: "#creditBoxes .credit-figures", message: "Purchase added" })) $("chargeDialog").close();
  else fail($("status").textContent);
};

// -- A payment towards the card, optionally taken from savings --
function openCreditPay(card) {
  creditTarget = JSON.stringify(card);
  const owed = creditOwed(card);
  $("creditPayInfo").textContent = card.name + ". Outstanding: " + signed(Math.max(0, owed));
  $("creditPayAmount").value = owed > 0 ? (owed / 100).toFixed(2) : "";
  $("creditPayAmount").max = (Math.max(0, owed) / 100).toFixed(2); // cannot pay more than is owed
  $("creditPayDate").value = todayText();
  $("creditPayNote").value = "";
  $("creditPayFromSavings").checked = false;
  $("creditPayError").textContent = owed > 0 ? "" : "Nothing is owed on this card.";
  $("creditPayDialog").showModal();
}

$("creditPayForm").onsubmit = async (event) => {
  event.preventDefault();
  const payment = { date: $("creditPayDate").value, amount: Number($("creditPayAmount").value), note: $("creditPayNote").value.trim(), added: Date.now() };
  const fromSavings = $("creditPayFromSavings").checked;
  const change = (d) => {
    changeItem("credit", creditTarget, (list, i) => {
      if (toCents(payment.amount) > creditOwed(list[i])) throw new Error("That is more than is owed on the card.");
      if (fromSavings) { // also a withdrawal in Savings, tied to this payment so removing the payment takes it back
        payment.entry = newLink();
        d.entries.push({ date: payment.date, type: "OUT", amount: payment.amount, where: "Credit", note: list[i].name, creditPay: payment.entry });
      }
      list[i].payments.push(payment);
    })(d);
  };
  if (await save(change, { rows: "#creditBoxes .credit-figures", message: "Payment recorded" })) $("creditPayDialog").close();
  else $("creditPayError").textContent = $("status").textContent;
};

// -- History: every purchase (with its extras) and payment, with a way to remove them --
function openCreditHistory(card) {
  creditTarget = JSON.stringify(card);
  $("creditHistoryTitle").textContent = card.name;
  $("creditHistoryInfo").textContent = signed(creditOwed(card)) + " outstanding of " + signed(toCents(card.limit));
  $("creditHistoryError").textContent = "";
  const position = data.credit.findIndex((x) => JSON.stringify(x) === creditTarget);
  const activity = creditActivity(card);
  const rows = activity.map((a) => {
    const li = make("li");
    if (a.kind === "extras") li.className = "extras";
    const info = make("div");
    const breakdown = a.kind === "extras"
      ? a.item.extras.map((x) => x.label + (x.mode === "percent" ? " " + x.value + "%" : "") + " " + signed(extraCents(a.item, x))).join(", ")
      : "";
    if (a.kind === "limit") {
      info.append(make("b", "", "+" + signed(toCents(a.item.amount)) + " limit"), " raised on " + showDate(a.date));
      info.append(make("small", "", "From " + signed(toCents(a.item.from)) + " to " + signed(toCents(a.item.to))));
      li.append(info);
      return li; // a limit change stays in the history
    }
    info.append(make("b", a.cents > 0 ? "money-out" : "money-in", (a.cents > 0 ? "+" : "−") + signed(Math.abs(a.cents))), " " + a.label + " on " + showDate(a.date));
    if (breakdown) info.append(make("small", "", breakdown));
    if (a.item.note && a.kind !== "extras") info.append(make("small", "", a.item.note));
    li.append(info);
    if (!card.archived && a.kind !== "extras") li.append(actionButton("Remove", "small delete", () => {
      ask("Remove " + (a.kind === "charge" ? "purchase" : "payment") + "?", a.label + " (" + signed(Math.abs(a.cents)) + (a.kind === "charge" && a.item.extras.length ? " plus its extras" : "") + ") will be removed." +
        (a.item.entry ? " Its withdrawal in Savings is archived too." : ""), "Remove", true,
      (d) => {
        let removed;
        changeItem("credit", creditTarget, (list, i) => { [removed] = list[i][a.kind === "charge" ? "charges" : "payments"].splice(a.index, 1); })(d);
        const taken = removed.entry && d.entries.find((e) => e.creditPay === removed.entry);
        if (taken) {
          taken.archived = true;
          delete taken.creditPay;
        }
      },
      () => openCreditHistory(data.credit[position]));
    }));
    return li;
  });
  // A purchase and its extras are shown together in one block (the extras row comes first, being the newer entry)
  const items = [];
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].classList.contains("extras")) { items.push(rows[i]); continue; }
    const purchase = rows[++i];
    const group = make("li", "group");
    const pair = make("div", "pair");
    pair.append(rows[i - 1].firstChild, make("hr"), purchase.firstChild);
    group.append(pair);
    const remove = purchase.querySelector("button");
    if (remove) group.append(remove);
    items.push(group);
  }
  $("creditHistoryList").replaceChildren(...items);
  if (!activity.length) $("creditHistoryList").append(make("li", "muted", "Nothing yet."));
  if (!$("creditHistoryDialog").open) $("creditHistoryDialog").showModal();
}

// -- The card's own extras (tax, fees...), set once and applied to every purchase --
const extraList = () => readExtras($("cardExtraRows")).filter((x) => x.label || x.value !== "").map((x) => ({ ...x, value: asValue(x.value) }));
const badExtra = (list) => list.find((x) => !x.label || x.value === "" || !Number.isFinite(safeFormula(String(x.value), 100)));
function previewExtras() {
  const list = extraList().filter((x) => x.label && x.value !== "");
  const bad = badExtra(extraList());
  const amount = Number($("extrasSample").value) || 0;
  $("extrasPreview").textContent = bad ? (bad.label ? "Cannot read the value for " + bad.label + "." : "Every extra needs a name and a value.")
    : !list.length ? "No extras: purchases cost exactly what you enter."
    : list.map((x) => x.label + " " + signed(extraCents({ amount, extras: [] }, x))).join(", ") + ". A purchase of " + signed(toCents(amount)) + " would cost " + signed(chargeCents({ amount, extras: list })) + ".";
  $("extrasPreview").className = "charge-total" + (bad ? " negative" : "");
}
function openExtras(card) {
  creditTarget = JSON.stringify(card);
  $("extrasInfo").textContent = card.name;
  $("cardExtraRows").replaceChildren();
  cardExtras(card).forEach((x) => addExtraRow(x, $("cardExtraRows"), previewExtras));
  $("extrasError").textContent = "";
  $("extrasSample").value = 1000;
  previewExtras();
  $("extrasDialog").showModal();
}
$("extrasSample").oninput = previewExtras;
$("addCardExtraBtn").onclick = () => {
  addExtraRow(undefined, $("cardExtraRows"), previewExtras);
  $("cardExtraRows").lastChild.querySelector(".x-label").focus();
  previewExtras();
};
$("extrasForm").onsubmit = async (event) => {
  event.preventDefault();
  const fail = (message) => ($("extrasError").textContent = message);
  const extras = extraList();
  const bad = badExtra(extras);
  if (bad) return fail(bad.label ? "Cannot read the value for " + bad.label + "." : "Give each extra a name and a value, or remove it.");
  if (await save(changeItem("credit", creditTarget, (items, i) => { items[i].extras = extras; }))) $("extrasDialog").close();
  else fail($("status").textContent);
};
$("addCreditBtn").onclick = () => openCredit(null);
$("creditToggle").onclick = () => {
  creditArchived = !creditArchived;
  render();
};
for (const name of ["credit", "charge", "creditPay", "creditHistory", "extras", "limit"]) $(name + "Close").onclick = () => $(name + "Dialog").close();

// ---- Allowance: one box per period ----
let editingPeriod = null;
let movePeriod = null; // the period receiving or spending
let editingMove = null; // position of the record being edited

// A period counts as active while it is running, or after its end while money is still left in it (to transfer).
// Once the end has passed and the balance is gone (spent or transferred), or when it is archived, it is inactive.
const isActive = (p) => !p.archived && (todayText() <= p.end || moveTotal(p.transactions, "IN") - moveTotal(p.transactions, "OUT") > 0);
const moveTotal = (moves, type) => moves.filter((m) => m.type === type).reduce((sum, m) => sum + toCents(m.amount), 0);
const periodName = (p) => showDate(p.start) + " – " + showDate(p.end);

function make(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function periodBox(p, expanded = false) {
  const key = JSON.stringify(p);
  const received = moveTotal(p.transactions, "IN");
  const spent = moveTotal(p.transactions, "OUT");
  const daysOver = Math.round((Date.parse(todayText()) - Date.parse(p.end)) / 86400000);
  // An ended period fades back (a little if money is left to transfer); it brightens on hover. Not in View.
  // An archived period with nothing left fades too, even if its dates have not passed yet.
  const done = daysOver > 0 || (p.archived && received - spent <= 0);
  const fades = done && !expanded ? (received - spent > 0 ? " faded left-over" : " faded") : "";
  const box = make("article", "card period" + (expanded ? " expanded" : "") + fades);
  // Only an indicator, sitting on the top border: an ended period can still be changed
  if (daysOver > 0) {
    box.append(make("span", "ended", "Period ended " + (daysOver === 1 ? "yesterday" : daysOver + "d ago")));
  }
  box.append(make("h3", "", periodName(p)));
  if (p.note) box.append(make("small", "muted", p.note));
  const left = received - spent;
  const head = make("div", "period-head"); // an active period says so; an ended one shows what is left
  const inactive = daysOver > 0 && left === 0; // ended with nothing left (spent or transferred away)
  head.append(make("strong", "period-left" + (daysOver > 0 ? (left < 0 ? " negative" : inactive ? " inactive" : "") : " active"), daysOver > 0 ? (inactive ? "Inactive" : signed(left)) : "Active"));
  if (daysOver > 0 && !inactive) head.append(make("span", "muted", "remaining"));
  else if (left > 0 && p.start <= todayText()) { // what can be spent each day for the rest of the period, today included
    const days = Math.round((Date.parse(p.end) - Date.parse(todayText())) / 86400000) + 1;
    head.append(make("span", "muted", moneyText(Math.floor(left / days) / 100) + " per day · " + days + (days === 1 ? " day" : " days") + " left"));
  }
  box.append(head);
  if (p.transactions.length === 0) box.append(make("small", "muted", "Record is empty. Add records with View, or through Savings (set Where to Allowance)."));

  if (expanded && !p.archived) { // Receive and Spend live in the big view
    const buttons = make("div", "period-buttons");
    buttons.append(actionButton("Receive", "", () => openMove(p, "IN")),
      actionButton("Spend", "", () => openMove(p, "OUT")));
    box.append(buttons);
  }

  const list = make("ul", "moves");
  p.transactions.map((m, index) => {
    const item = make("li", "");
    const info = make("div", "");
    info.append(make("span", "", m.what), make("small", "muted", showDate(m.date) + (m.note ? " · " + m.note : "")));
    const amount = make("b", m.type === "IN" ? "money-in" : "money-out",
      (m.type === "IN" ? "+" : "−") + moneyText(Number(m.amount)));
    item.append(info, amount);
    if (!expanded) { // records are changed inside View, not on the container
    } else if (m.transfer) { // moved between periods: undoing it from either side removes both (a period archived by an earlier version comes back too)
      item.append(actionButton("✕", "small delete", () => ask("Undo transfer?",
        "Both sides of this transfer are removed and the earlier period gets its money back.", "Undo", true,
        (d) => d.allowance.forEach((x) => {
          const source = x.transactions.some((t) => t.transfer === m.transfer && t.type === "OUT");
          x.transactions = x.transactions.filter((t) => t.transfer !== m.transfer);
          if (source) delete x.archived;
        }))));
      item.lastChild.setAttribute("aria-label", "Undo transfer");
    } else if (!p.archived) {
      if (!m.link) item.append(actionButton("Edit", "small", () => openMove(p, m.type, index))); // a transfer is edited in Savings
      item.append(actionButton("✕", "small delete", () => ask("Remove record?",
        m.what + " (" + moneyText(Number(m.amount)) + ") will be removed." +
          (m.link ? " The matching entry in Savings is archived too." : ""), "Remove", true,
        (d) => {
          changeItem("allowance", key, (all, i) => all[i].transactions.splice(index, 1))(d);
          const from = m.link && d.entries.find((e) => e.link === m.link);
          if (from) {
            from.archived = true;
            delete from.link;
          }
        })));
      item.lastChild.setAttribute("aria-label", "Remove");
    }
    return item;
  }).reverse().forEach((item) => list.append(item)); // newest on top
  box.append(list);

  const actions = make("div", "period-actions");
  const today = todayText();
  const active = data.allowance.filter((x) => !x.archived && today <= x.end); // the ones that say "Active": running now or still to come
  if (daysOver > 0 && left > 0 && !p.archived) { // what is left moves on to an active period
    const move = actionButton("Transfer funds", "small transfer", () => {
      if (active.length > 1) return openTransfer(p, left, active);
      ask("Transfer funds?", moneyText(left / 100) + " will move to " + periodName(active[0]) + ".",
        "Transfer", false, transferFunds(key, JSON.stringify(active[0])));
    });
    move.disabled = active.length === 0;
    move.title = active.length ? "" : "There is no active period to transfer to";
    actions.append(move);
  }
  if (!expanded) actions.append(actionButton("View", "small", () => openView(p)));
  if (!p.archived) actions.append(actionButton("Edit period", "small", () => openPeriod(p)));
  if (!expanded) actions.append(...archiveButtons("allowance", p, "The period " + periodName(p))); // not from the big view
  const totals = make("div", "period-totals");
  totals.append(make("span", "", "Total received " + moneyText(received / 100)), make("span", "", "Total spent " + moneyText(spent / 100)));
  if (expanded) { // in View the totals sit on the left and the buttons on the right, on one line
    const foot = make("div", "period-foot");
    foot.append(totals, actions);
    box.append(foot);
  } else box.append(totals, actions);
  return box;
}

// A summary card: its number lights up on hover and a short note slides in (see style.css)
const count = (n, one, many = one + "s") => n + " " + (n === 1 ? one : many);
function cardNote(id, tone, note) {
  const card = $(id).closest(".stat");
  card.dataset.tone = tone; // green, red or accent
  card.dataset.tip = note;
  card.tabIndex = 0;
}

function renderAllowance() {
  const moves = data.allowance.filter((p) => !p.archived).flatMap((p) => p.transactions);
  const real = moves.filter((m) => !m.transfer); // moving money between periods is not money received or spent
  $("allowIn").textContent = moneyText(moveTotal(real, "IN") / 100);
  $("allowOut").textContent = moneyText(moveTotal(real, "OUT") / 100);
  const bank = moveTotal(moves, "IN") - moveTotal(moves, "OUT");
  $("allowLeft").textContent = moneyText(bank / 100);
  const periods = data.allowance.filter(isActive).length;
  cardNote("allowLeft", bank < 0 ? "red" : "green", periods ? "Across " + count(periods, "active period") : data.allowance.some((p) => !p.archived) ? "No active periods" : "No periods yet");
  cardNote("allowIn", "green", count(real.filter((m) => m.type === "IN").length, "record") + " received");
  cardNote("allowOut", "red", count(real.filter((m) => m.type === "OUT").length, "record") + " spent");
  listHeader(data.allowance, allowArchived, "allowTitle", "Allowance", "allowToggle", "addAllowBtn");

  const boxes = data.allowance.filter((p) => Boolean(p.archived) === allowArchived)
    .reverse() // newest added first
    .sort((a, b) => (allowArchived ? b.start.localeCompare(a.start) || b.end.localeCompare(a.end) : 0)) // the archive: latest period first
    .map((p) => periodBox(p));
  $("allowBoxes").replaceChildren(...boxes);
  if (!boxes.length) $("allowBoxes").append(make("p", "muted", allowArchived ? "Nothing archived." : "No periods yet."));
  sizePeriods();
  refreshView();
}

// The big view of one period, kept up to date while it is open
let viewing = -1; // position of that period in the list
// Moves what is left of an ended period into an active one
function transferFunds(fromKey, toKey) {
  return (d) => {
    const today = todayText();
    const from = d.allowance.find((x) => JSON.stringify(x) === fromKey);
    const to = d.allowance.find((x) => JSON.stringify(x) === toKey);
    if (!from || !to) throw new Error("That period changed. Reload the page.");
    const amount = (moveTotal(from.transactions, "IN") - moveTotal(from.transactions, "OUT")) / 100;
    if (amount <= 0) throw new Error("There is nothing left to transfer.");
    const added = Date.now();
    const transfer = newLink();
    from.transactions.push({ date: from.end, type: "OUT", amount, what: "Transferred funds", note: "to " + periodName(to), added, transfer });
    to.transactions.push({ date: today < to.start ? to.start : today, type: "IN", amount, what: "Transferred funds", note: "from " + periodName(from), added, transfer });
  };
}

let transferring = null;
function openTransfer(period, left, active) {
  transferring = JSON.stringify(period);
  $("transferInfo").textContent = moneyText(left / 100) + " from " + periodName(period) + " will move to the period you choose.";
  $("transferTo").replaceChildren(...active.map((x) => new Option(periodName(x), JSON.stringify(x))));
  $("transferError").textContent = "";
  $("transferDialog").showModal();
}
$("transferForm").onsubmit = async (event) => {
  event.preventDefault();
  if (await save(transferFunds(transferring, $("transferTo").value))) $("transferDialog").close();
  else $("transferError").textContent = $("status").textContent;
};
$("transferClose").onclick = () => $("transferDialog").close();
styleSelect($("transferTo"), "Transfer to");

function openView(period) {
  viewing = data.allowance.indexOf(period);
  $("viewDialog").showModal();
  refreshView();
}

function refreshView() {
  if (!$("viewDialog").open) return;
  const period = data.allowance[viewing];
  if (period) {
    $("viewBody").replaceChildren(periodBox(period, true));
    fitTotals();
  } else $("viewDialog").close();
}
$("viewClose").onclick = () => $("viewDialog").close();

// Boxes reach from where they start to a small gap above the bottom of the screen
// The totals bar shrinks its text until it fits, instead of cutting it off
function fitTotals() {
  document.querySelectorAll(".period-totals span").forEach((span) => {
    let size = 0.8;
    span.style.fontSize = size + "rem";
    while (span.scrollWidth > span.clientWidth && size > 0.45) span.style.fontSize = (size -= 0.02) + "rem";
  });
}

function sizePeriods() {
  const list = $("allowBoxes");
  if (!list.offsetParent) return; // not on screen, so it cannot be measured
  fitTotals();
  const top = list.getBoundingClientRect().top + window.scrollY;
  const gap = 32; // same as the space above the page
  // Never so short that the records disappear on small screens
  list.style.setProperty("--period-height", Math.max(420, window.innerHeight - top - gap) + "px");
}
window.addEventListener("resize", sizePeriods);

function openPeriod(period) {
  editingPeriod = period ? JSON.stringify(period) : null;
  $("periodTitle").textContent = period ? "Edit period" : "New period";
  $("periodSubmit").textContent = period ? "Save changes" : "Create";
  $("periodStart").value = period ? period.start : todayText();
  $("periodEnd").value = period ? period.end : "";
  $("periodNote").value = period ? period.note || "" : "";
  $("periodError").textContent = "";
  $("periodDialog").showModal();
}

$("periodForm").onsubmit = async (event) => {
  event.preventDefault();
  const fields = { start: $("periodStart").value, end: $("periodEnd").value, note: $("periodNote").value.trim() };
  if (fields.end < fields.start) return ($("periodError").textContent = "The end date is before the start date.");
  const change = editingPeriod
    ? changeItem("allowance", editingPeriod, (all, i) => (all[i] = { ...all[i], ...fields }))
    : (d) => d.allowance.push({ ...fields, transactions: [] });
  if (await save(change, editingPeriod ? null : { rows: "#allowBoxes .period", message: "New period added" })) $("periodDialog").close();
  else $("periodError").textContent = $("status").textContent;
};

function openMove(period, type, index) {
  movePeriod = JSON.stringify(period);
  editingMove = index === undefined ? null : index;
  const move = editingMove === null ? null : period.transactions[index];
  $("allowFormTitle").textContent = move ? "Edit record" : type === "IN" ? "Receive" : "Spend";
  $("allowSubmit").textContent = move ? "Save changes" : "Add";
  // Today, kept within the period
  const today = todayText();
  $("allowDate").value = move ? move.date : today < period.start ? period.start : today > period.end ? period.end : today;
  $("allowType").value = type;
  $("allowAmount").value = move ? move.amount : "";
  $("allowFor").value = move ? move.what : "";
  $("allowNote").value = move ? move.note || "" : "";
  $("allowError").textContent = "";
  $("fromSavings").checked = false;
  setLocked($("allowFor"), false, move ? move.what : "");
  showFromSavings();
  closeAllowPlaces();
  $("allowDialog").showModal();
}

$("allowForm").onsubmit = async (event) => {
  event.preventDefault();
  const link = $("fromSavings").checked ? newLink() : null; // the box is only ticked while it is shown
  const move = {
    date: $("allowDate").value, type: $("allowType").value, amount: Number($("allowAmount").value),
    what: link ? "Savings" : $("allowFor").value.trim(), note: $("allowNote").value.trim(),
  };
  if (link) move.link = link;
  const change = (d) => {
    changeItem("allowance", movePeriod, (all, i) => {
      if (editingMove === null) all[i].transactions.push({ ...move, added: Date.now() });
      else all[i].transactions[editingMove] = { ...move, added: all[i].transactions[editingMove].added };
    })(d);
    if (link) d.entries.push({ date: move.date, type: move.type === "IN" ? "OUT" : "IN", amount: move.amount, where: "Allowance", note: TRANSFER_NOTES.savings[move.type === "IN" ? "OUT" : "IN"], link });
  };
  if (await save(change, editingMove === null ? { rows: "#viewBody .moves li", message: "New record added" } : null)) $("allowDialog").close();
  else $("allowError").textContent = $("status").textContent;
};
$("periodClose").onclick = () => $("periodDialog").close();

// The savings checkbox only fits a new record, and its wording follows Receive or Spend
function showFromSavings() {
  $("fromSavingsRow").hidden = editingMove !== null;
  $("fromSavingsText").textContent = $("allowType").value === "IN" ? "Take this from savings" : "Put this into savings";
  if ($("fromSavingsRow").hidden) $("fromSavings").checked = false;
}
// The note is filled in for the savings checkbox, and cleared again unless the user wrote their own
const ALLOWANCE_AUTO_NOTES = Object.values(TRANSFER_NOTES.allowance);
function setSavingsNote() {
  const note = $("allowNote");
  const own = note.value.trim() !== "" && !ALLOWANCE_AUTO_NOTES.includes(note.value);
  if (own) return;
  note.value = $("fromSavings").checked ? TRANSFER_NOTES.allowance[$("allowType").value] : "";
}
$("allowType").addEventListener("change", () => {
  if ($("fromSavings").checked) setLocked($("allowFor"), false);
  $("fromSavings").checked = false;
  setSavingsNote();
  showFromSavings();
});
$("fromSavings").onchange = () => {
  setLocked($("allowFor"), $("fromSavings").checked, $("fromSavings").checked ? "Savings" : "");
  setSavingsNote();
  closeAllowPlaces();
};
follow($("allowFor"), $("fromSavings"), "Savings");

$("addDebtBtn").onclick = () => openDebt(null);
$("addAllowBtn").onclick = () => openPeriod(null);
$("debtClose").onclick = () => $("debtDialog").close();
$("payClose").onclick = () => $("payDialog").close();
$("allowClose").onclick = () => $("allowDialog").close();
$("debtToggle").onclick = () => {
  debtArchived = !debtArchived;
  render();
};
$("allowToggle").onclick = () => {
  allowArchived = !allowArchived;
  render();
};
// ---- Budget: one budget per month, each with its own categories, limits and expenses ----
let budgetMonth = todayText().slice(0, 7); // the month shown, as YYYY-MM
let editingCategory = null;
let editingExpense = null;

const monthDate = (ym, by = 0) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + by, 1);
const monthName = (ym) => monthDate(ym).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const shiftMonth = (ym, by) => { const d = monthDate(ym, by); return d.getFullYear() + "-" + pad(d.getMonth() + 1); };
const signed = (cents) => (cents < 0 ? "−" : "") + moneyText(Math.abs(cents) / 100);

const hasAllowance = () => data.allowance.some((p) => !p.archived);

// The budget of a month inside a database that was just read
function monthBudget(d, month) {
  const budget = d.budgets.find((b) => b.month === month);
  if (!budget) throw new Error("That budget changed. Reload the page.");
  return budget;
}

// The allowance bank for one month: what was available (carried over plus received) and what was spent
function allowanceFlow(month) {
  const moves = data.allowance.filter((p) => !p.archived).flatMap((p) => p.transactions);
  const before = moves.filter((m) => m.date.slice(0, 7) < month);
  const during = moves.filter((m) => m.date.startsWith(month));
  return {
    available: moveTotal(before, "IN") - moveTotal(before, "OUT") + moveTotal(during, "IN"),
    spent: moveTotal(during.filter((m) => !m.transfer), "OUT"),
  };
}

// What a month's budget adds up to, with the allowance counted when it is linked
function budgetFigures(budget) {
  const bank = budget.allowanceLinked ? allowanceFlow(budget.month) : { available: 0, spent: 0 };
  return {
    budgeted: budget.categories.reduce((sum, c) => sum + toCents(c.limit), 0) + bank.available,
    spent: budget.expenses.filter((e) => !e.archived).reduce((sum, e) => sum + toCents(e.amount), 0) + bank.spent,
  };
}

function renderBudget() {
  const budget = data.budgets.find((b) => b.month === budgetMonth);
  $("budgetMonth").textContent = monthName(budgetMonth);
  $("budgetBody").hidden = !budget;
  $("budgetEmpty").hidden = Boolean(budget);
  $("budgetEmpty").textContent = "There is no budget for " + monthName(budgetMonth) + " yet. Press “+ New budget” to create one.";
  $("deleteBudgetBtn").hidden = !budget;
  if (!budget) return;

  const month = budget.month;
  const owner = (d) => monthBudget(d, month);
  const counted = budget.expenses.filter((e) => !e.archived);
  const spentIn = (name) => counted.filter((e) => e.category === name).reduce((sum, e) => sum + toCents(e.amount), 0);
  // The allowance is its own category, but only in months where it was linked
  const linked = Boolean(budget.allowanceLinked);
  const bank = linked ? allowanceFlow(month) : { available: 0, spent: 0 };
  const { budgeted, spent } = budgetFigures(budget);
  $("budgetTotal").textContent = moneyText(budgeted / 100);
  $("budgetSpent").textContent = moneyText(spent / 100);
  $("budgetLeft").textContent = signed(budgeted - spent);
  $("budgetLeft").className = spent > budgeted ? "negative" : "";
  cardNote("budgetTotal", "accent", count(budget.categories.length + (linked ? 1 : 0), "category", "categories"));
  cardNote("budgetSpent", "red", count(counted.length, "expense") + (linked ? " and the allowance" : ""));
  cardNote("budgetLeft", spent > budgeted ? "red" : "green", spent > budgeted ? "Over by " + moneyText((spent - budgeted) / 100)
    : budgeted > 0 ? Math.ceil(((budgeted - spent) / budgeted) * 100) + "% of the budget left" : "No budget set");

  // limit is null for spending in a category that was removed from this budget
  $("categoryRows").replaceChildren();
  const line = (name, used, limit, buttons, note = "") => {
    const { row, cell } = addRow("categoryRows", [name, limit === null ? "—" : signed(limit - used), "",
      limit === null ? "—" : moneyText(limit / 100), moneyText(used / 100), note]);
    wrapText(row.cells[0], "name-cell");
    wrapText(row.cells[5], "note-cell");
    if (limit !== null) {
      row.cells[1].className = used > limit ? "money-out" : "money-in";
      const usage = make("div", "usage");
      const bar = document.createElement("progress");
      bar.max = Math.max(limit, 1);
      bar.value = used;
      bar.className = used > limit ? "over" : "";
      usage.append(bar, make("small", "", limit > 0 ? Math.floor((used / limit) * 100) + "%" : "—"));
      row.cells[2].append(usage);
    }
    cell.append(...buttons);
  };
  $("linkAllowanceBtn").hidden = linked;
  $("linkAllowanceBtn").disabled = !hasAllowance();
  $("linkAllowanceBtn").title = hasAllowance() ? "" : "Create an allowance period first";
  if (linked) {
    // the note on the allowance container(s) running during this month
    const notes = data.allowance.filter((p) => isActive(p) && p.note && p.start <= month + "-31" && p.end >= month + "-01").map((p) => p.note);
    line("Allowance", bank.spent, bank.available, [actionButton("Unlink", "small delete", () => ask("Unlink allowance?",
      "The allowance will no longer count in this month's budget. Its records stay in the Allowance panel.", "Unlink", true,
      (d) => { delete monthBudget(d, month).allowanceLinked; }))], notes.join(", "));
  }
  budget.categories.forEach((c) => { // the order they were added in
    const key = JSON.stringify(c);
    line(c.name, spentIn(c.name), toCents(c.limit), [
      actionButton("Edit", "small", () => openCategory(c)),
      actionButton("Remove", "small delete", () => ask("Remove category?",
        c.name + " will be removed from this month's budget. Its expenses are kept and show as having no budget.", "Remove", true,
        changeItem("categories", key, (list, i) => list.splice(i, 1), owner)))], c.note || "");
  });
  const known = new Set(budget.categories.map((c) => c.name));
  [...new Set(counted.map((e) => e.category))].filter((name) => !known.has(name))
    .forEach((name) => line(name + " (no budget)", spentIn(name), null, []));

  listHeader(budget.expenses, expenseArchived, "expenseTitle", "Expenses", "expenseToggle", "addExpenseBtn");
  const canAdd = budget.categories.length > 0; // the allowance is only shown here, never changed
  $("addExpenseBtn").disabled = !canAdd;
  $("addExpenseBtn").title = canAdd ? "" : "Add a category first";
  $("expenseRows").replaceChildren();
  const items = expenseItems(budget, expenseArchived);
  items.slice(0, expenseArchived ? items.length : RECENT).forEach((item) => expenseRow($("expenseRows"), item, month));
  $("expenseAllBtn").hidden = expenseArchived || items.length <= RECENT;
  $("expenseAllBtn").textContent = "View all (" + items.length + ")";
  renderAll();
}

// The month's expenses, newest added first. Spending from the allowance is listed with them; it is changed in the Allowance panel
function expenseItems(budget, archived) {
  const fromBank = archived || !budget.allowanceLinked ? [] : data.allowance.filter((p) => !p.archived).flatMap((p) => p.transactions)
    .filter((m) => m.type === "OUT" && !m.transfer && m.date.startsWith(budget.month)).reverse();
  const items = [...budget.expenses.filter((e) => Boolean(e.archived) === archived)
    .reverse() // newest added on top
    .map((e) => ({ added: e.added, e })), ...fromBank.map((m) => ({ added: m.added, m }))];
  return items.sort((a, b) => (b.added || 0) - (a.added || 0)); // older records without a time keep their order below
}

function expenseRow(tbody, { e, m }, month) {
  const { row, cell } = addRow(tbody, e
    ? [showDate(e.date), e.category, "−" + moneyText(Number(e.amount)), e.note || ""]
    : [showDate(m.date), "Allowance", "−" + moneyText(Number(m.amount)), m.what + (m.note ? " · " + m.note : "")]);
  row.className = "out";
  wrapText(row.cells[1], "name-cell");
  wrapText(row.cells[3], "note-cell");
  if (!e) return cell.append(make("small", "muted", "In Allowance"));
  if (!e.archived) cell.append(actionButton("Edit", "small", () => openExpense(e)));
  cell.append(...archiveButtons("expenses", e, "The " + moneyText(Number(e.amount)) + " expense for " + e.category, (d) => monthBudget(d, month)));
}

$("expenseAllBtn").onclick = () => {
  const month = budgetMonth;
  openAll({
    title: "Expenses · " + monthName(month), columns: ["Date", "Category", "Amount", "Note", ""],
    items: () => { const b = data.budgets.find((x) => x.month === month); return b ? expenseItems(b, false) : []; },
    date: ({ e, m }) => (e || m).date, amount: ({ e, m }) => Number((e || m).amount), place: ({ e }) => (e ? e.category : "Allowance"), placeLabel: "Categories",
    text: ({ e, m }) => e ? [e.date, e.category, e.amount, e.note].join(" ") : [m.date, "Allowance", m.amount, m.what, m.note].join(" "),
    build: (tbody, item) => expenseRow(tbody, item, month),
  });
};

$("monthPrev").onclick = () => { budgetMonth = shiftMonth(budgetMonth, -1); renderBudget(); };
$("monthNext").onclick = () => { budgetMonth = shiftMonth(budgetMonth, 1); renderBudget(); };
$("expenseToggle").onclick = () => {
  expenseArchived = !expenseArchived;
  renderBudget();
};

// A new budget has no expenses and no linked allowance. Its categories can be copied from another month.
function openNewBudget() {
  const latest = data.budgets.map((b) => b.month).sort().at(-1);
  const shownHasBudget = data.budgets.some((b) => b.month === budgetMonth);
  $("newBudgetMonth").value = shownHasBudget ? shiftMonth(latest, 1) : budgetMonth;
  const months = data.budgets.map((b) => b.month).sort().reverse(); // newest first
  $("copyFrom").replaceChildren(...months.map((m) => new Option(monthName(m), m)));
  $("copyRow").hidden = months.length === 0;
  $("copyBudget").checked = months.length > 0;
  pickCopySource();
  $("newBudgetError").textContent = "";
  $("newBudgetDialog").showModal();
}

// The month before the new one if it has a budget, otherwise the latest earlier one
function pickCopySource() {
  const month = $("newBudgetMonth").value;
  const months = [...$("copyFrom").options].map((o) => o.value);
  $("copyFrom").value = months.includes(shiftMonth(month, -1)) ? shiftMonth(month, -1) : months.find((m) => m < month) || months[0] || "";
  $("copyFrom").dispatchEvent(new Event("change"));
  setLocked($("copyFrom"), !$("copyBudget").checked);
}
$("newBudgetMonth").addEventListener("change", pickCopySource);
$("copyBudget").onchange = () => setLocked($("copyFrom"), !$("copyBudget").checked);

$("newBudgetForm").onsubmit = async (event) => {
  event.preventDefault();
  const month = $("newBudgetMonth").value;
  const from = $("copyRow").hidden || !$("copyBudget").checked ? "" : $("copyFrom").value;
  const change = (d) => {
    if (d.budgets.some((b) => b.month === month)) throw new Error("There is already a budget for that month.");
    const source = from && d.budgets.find((b) => b.month === from);
    if (from && !source) throw new Error("The budget to copy from changed. Reload the page.");
    d.budgets.push({ month, categories: source ? source.categories.map((c) => ({ name: c.name, limit: c.limit, note: c.note || "" })) : [], expenses: [] });
  };
  if (await save(change)) {
    budgetMonth = month;
    $("newBudgetDialog").close();
    renderBudget();
  } else $("newBudgetError").textContent = $("status").textContent;
};

$("deleteBudgetBtn").onclick = () => {
  const month = budgetMonth;
  ask("Delete this budget?", "The budget for " + monthName(month) + ", with its categories and expenses, will be deleted. This cannot be undone.",
    "Delete", true, (d) => d.budgets.splice(d.budgets.indexOf(monthBudget(d, month)), 1));
};

function openCategory(category) {
  editingCategory = category ? JSON.stringify(category) : null;
  $("categoryFormTitle").textContent = category ? "Edit category" : "Add category";
  $("categorySubmit").textContent = category ? "Save changes" : "Add";
  $("categoryName").value = category ? category.name : "";
  $("categoryLimit").value = category ? category.limit : "";
  $("categoryNote").value = category ? category.note || "" : "";
  $("categoryError").textContent = "";
  $("categoryDialog").showModal();
}

$("categoryForm").onsubmit = async (event) => {
  event.preventDefault();
  const month = budgetMonth;
  const fields = { name: $("categoryName").value.trim(), limit: Number($("categoryLimit").value), note: $("categoryNote").value.trim() };
  const old = editingCategory ? JSON.parse(editingCategory) : null;
  const change = (d) => {
    const budget = monthBudget(d, month);
    const same = (name) => name.toLowerCase() === fields.name.toLowerCase();
    if (same("Allowance")) throw new Error("Allowance is reserved. Use “Link allowance” to add it to the budget.");
    if (budget.categories.some((c) => same(c.name) && (!old || c.name !== old.name))) {
      throw new Error("There is already a category with that name.");
    }
    if (!old) {
      budget.categories.push(fields);
      return;
    }
    changeItem("categories", editingCategory, (list, i) => (list[i] = fields), () => budget)(d);
    budget.expenses.forEach((e) => { if (e.category === old.name) e.category = fields.name; }); // keep them together
  };
  if (await save(change, editingCategory ? null : { rows: "#categoryRows tr", message: "New category added" })) $("categoryDialog").close();
  else $("categoryError").textContent = $("status").textContent;
};

function openExpense(expense) {
  editingExpense = expense ? JSON.stringify(expense) : null;
  $("expenseFormTitle").textContent = expense ? "Edit expense" : "Add expense";
  $("expenseSubmit").textContent = expense ? "Save changes" : "Add";
  const budget = data.budgets.find((b) => b.month === budgetMonth);
  const names = budget.categories.map((c) => c.name);
  if (expense && !names.includes(expense.category)) names.push(expense.category);
  $("expenseCategory").replaceChildren(...names.sort((a, b) => a.localeCompare(b)).map((n) => new Option(n, n)));
  if (expense) $("expenseCategory").value = expense.category;
  // Dates stay inside the month shown, so the new expense appears right here
  const first = budgetMonth + "-01";
  const last = budgetMonth + "-" + pad(new Date(Number(budgetMonth.slice(0, 4)), Number(budgetMonth.slice(5)), 0).getDate());
  $("expenseDate").min = first;
  $("expenseDate").max = last;
  const today = todayText();
  $("expenseDate").value = expense ? expense.date : today.startsWith(budgetMonth) ? today : first;
  $("expenseAmount").value = expense ? expense.amount : "";
  $("expenseNote").value = expense ? expense.note || "" : "";
  $("expenseError").textContent = "";
  $("expenseDialog").showModal();
}

$("expenseForm").onsubmit = async (event) => {
  event.preventDefault();
  const month = budgetMonth;
  const expense = {
    date: $("expenseDate").value, category: $("expenseCategory").value,
    amount: Number($("expenseAmount").value), note: $("expenseNote").value.trim(), added: Date.now(),
  };
  const owner = (d) => monthBudget(d, month);
  const change = editingExpense
    ? changeItem("expenses", editingExpense, (list, i) => (list[i] = { ...expense, added: list[i].added }), owner)
    : (d) => owner(d).expenses.push(expense);
  if (await save(change, editingExpense ? null : { rows: "#expenseRows tr", message: "New expense added" })) $("expenseDialog").close();
  else $("expenseError").textContent = $("status").textContent;
};

$("newBudgetBtn").onclick = openNewBudget;
$("newBudgetClose").onclick = () => $("newBudgetDialog").close();
$("addCategoryBtn").onclick = () => openCategory(null);
$("linkAllowanceBtn").onclick = () => {
  const month = budgetMonth;
  save((d) => { monthBudget(d, month).allowanceLinked = true; });
};
$("addExpenseBtn").onclick = () => openExpense(null);
$("categoryClose").onclick = () => $("categoryDialog").close();
$("expenseClose").onclick = () => $("expenseDialog").close();
styleSelect($("expenseCategory"), "Category");
styleSelect($("copyFrom"), "Copy categories from");

// ---- Bills: things you pay again and again (or once), each with its next due date ----
const REPEATS = { none: "Once", daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly", seasonal: "Seasonal" }; // seasonal has no due date
let editingBill = null;
let payingBill = null;

const dateText = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());

// The due date after the one that was just paid. A shorter month ends on its last day.
function nextDue(date, repeat) {
  const [y, m, day] = date.split("-").map(Number);
  if (repeat === "daily" || repeat === "weekly") return dateText(new Date(y, m - 1, day + (repeat === "daily" ? 1 : 7)));
  const first = new Date(y, m - 1 + (repeat === "yearly" ? 12 : 1), 1);
  return dateText(new Date(first.getFullYear(), first.getMonth(), Math.min(day, new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate())));
}

const DUE_SOON_DAYS = 7; // a bill due within a week gets a warning mark
const daysUntil = (date, today) => Math.round((Date.parse(date) - Date.parse(today)) / 86400000);

// A red "!" after the date of something overdue or due within a week
function addDueMark(cell, due, today = todayText()) {
  if (!due) return;
  const left = daysUntil(due, today);
  if (left > DUE_SOON_DAYS) return;
  const mark = make("span", "due-mark", "!");
  const tip = left < 0 ? "Overdue by " + -left + (left === -1 ? " day" : " days") : left === 0 ? "Due today" : left === 1 ? "Due tomorrow" : "Due in " + left + " days";
  mark.dataset.tip = tip; // shown by the style sheet on hover
  mark.tabIndex = 0;
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", tip);
  cell.append(" ", mark);
}

function renderBills() {
  const today = todayText();
  const active = data.bills.filter((b) => !b.archived);
  const unpaid = active.filter((b) => !b.paid);
  const sum = (list) => moneyText(list.reduce((total, b) => total + toCents(b.amount), 0) / 100);
  const dated = unpaid.filter((b) => b.due); // a seasonal bill has no due date, so it is never overdue or due soon
  const overdue = dated.filter((b) => b.due < today);
  $("billsOverdue").textContent = sum(overdue);
  $("billsOverdue").className = overdue.length ? "negative" : "";
  $("billsSoon").textContent = sum(dated.filter((b) => b.due >= today && b.due.startsWith(today.slice(0, 7))));
  $("billsTotal").textContent = sum(unpaid); // everything still to pay in the list
  const paidNow = active.flatMap((b) => b.payments).filter((p) => p.date.startsWith(today.slice(0, 7)));
  $("billsPaid").textContent = sum(paidNow);
  const soon = dated.filter((b) => b.due >= today && b.due.startsWith(today.slice(0, 7))).sort((a, b) => a.due.localeCompare(b.due));
  const next = soon.length ? daysUntil(soon[0].due, today) : 0;
  cardNote("billsOverdue", "red", overdue.length ? count(overdue.length, "bill") + " overdue" : "Nothing overdue");
  cardNote("billsSoon", "accent", soon.length ? count(soon.length, "bill") + ", next " + (next === 0 ? "is today" : next === 1 ? "is tomorrow" : "in " + next + " days") : "Nothing due this month");
  cardNote("billsPaid", "green", count(paidNow.length, "payment"));
  cardNote("billsTotal", "accent", count(unpaid.length, "bill") + " in the list"); // the bills shown in the Bills table

  listHeader(data.bills, billsArchived, "billsTitle", "Bills", "billsToggle", "addBillBtn");
  $("billHistory").hidden = billsArchived;
  $("billRows").replaceChildren();
  data.bills.filter((b) => Boolean(b.archived) === billsArchived && (billsArchived || !b.paid)) // a paid one-time bill moves to the Paid list
    .sort((a, b) => Number(Boolean(a.paid)) - Number(Boolean(b.paid)) || Number(!a.due) - Number(!b.due) || a.due.localeCompare(b.due)) // soonest due first, no due date last
    .forEach((b) => {
      const late = !b.paid && b.due !== "" && b.due < today;
      const { row, cell } = addRow("billRows", [b.due ? showDate(b.due) + (late ? " (overdue)" : "") : "No due date", b.name,
        b.paid ? "Paid" : moneyText(Number(b.amount)), REPEATS[b.repeat], b.note || ""]);
      row.className = late ? "overdue" : "";
      if (!b.paid) addDueMark(row.cells[0], b.due);
      row.cells[2].className = b.paid ? "debt-paid" : "debt-amount";
      wrapText(row.cells[1], "name-cell");
      wrapText(row.cells[4], "note-cell");
      if (!b.archived) {
        cell.append(actionButton("Pay", "small", () => openBillPay(b)), actionButton("Edit", "small", () => openBill(b)));
      }
      cell.append(...archiveButtons("bills", b, "The bill " + b.name + " (" + moneyText(Number(b.amount)) + ")"));
    });

  // Everything paid so far, newest on top: the last few here, the rest in View all
  const paid = paidBills();
  $("billPaidRows").replaceChildren();
  paid.slice(0, RECENT).forEach((item) => billPaidRow($("billPaidRows"), item));
  $("billPaidAllBtn").hidden = paid.length <= RECENT;
  $("billPaidAllBtn").textContent = "View all (" + paid.length + ")";
}

const paidBills = () => data.bills.filter((b) => !b.archived)
  .flatMap((b) => b.payments.map((p, i) => ({ b, p, latest: i === b.payments.length - 1 })))
  .sort((x, y) => (y.p.added || 0) - (x.p.added || 0));

// Only a bill's latest payment can be undone
function billPaidRow(tbody, { b, p, latest }) {
  const { row, cell } = addRow(tbody, [showDate(p.date), b.name, moneyText(Number(p.amount)), p.via || "—", p.method || "—", p.note || ""]);
  row.cells[2].className = "debt-amount";
  wrapText(row.cells[1], "name-cell");
  wrapText(row.cells[5], "note-cell");
  if (!latest) return;
  cell.append(actionButton("Undo", "small delete", () => ask("Undo payment?",
    "The payment of " + moneyText(Number(p.amount)) + " for " + b.name + " will be removed" +
      (p.for ? ", and the bill is due again on " + showDate(p.for) : "") + (p.entry ? ". Its withdrawal in Savings is archived too" : "") + ".",
    "Undo", true, (d) => {
      let undone;
      changeItem("bills", JSON.stringify(b), (list, i) => {
        undone = list[i].payments.pop();
        list[i].due = undone.for;
        delete list[i].paid;
      })(d);
      const taken = undone.entry && d.entries.find((e) => e.billPay === undone.entry); // paid from savings
      if (taken) {
        taken.archived = true;
        delete taken.billPay;
      }
    })));
  // a one-time bill that is done can only be archived from here
  if (b.paid) cell.append(...archiveButtons("bills", b, "The bill " + b.name + " (" + moneyText(Number(b.amount)) + ")"));
}

$("billPaidAllBtn").onclick = () => openAll({
  title: "Paid", columns: ["Date paid", "Bill", "Amount paid", "Deducted from", "Payment method", "Note", ""],
  items: paidBills,
  date: ({ p }) => p.date, amount: ({ p }) => Number(p.amount), place: ({ p }) => p.via || "—", placeLabel: "Deducted from",
  text: ({ b, p }) => [p.date, b.name, p.amount, p.via, p.method, p.note].join(" "),
  build: billPaidRow,
});

function openBill(bill) {
  editingBill = bill ? JSON.stringify(bill) : null;
  $("billFormTitle").textContent = bill ? "Edit bill" : "Add bill";
  $("billSubmit").textContent = bill ? "Save changes" : "Add";
  $("billName").value = bill ? bill.name : "";
  $("billAmount").value = bill ? bill.amount : "";
  $("billDue").value = bill ? bill.due : todayText();
  $("billRepeat").value = bill ? bill.repeat : "monthly";
  showBillDue();
  $("billNote").value = bill ? bill.note || "" : "";
  $("billError").textContent = "";
  $("billDialog").showModal();
}

// A seasonal bill has no due date to fill in
function showBillDue() {
  const seasonal = $("billRepeat").value === "seasonal";
  $("billDueRow").hidden = seasonal;
  $("billDue").required = !seasonal;
}
$("billRepeat").addEventListener("change", showBillDue);

$("billForm").onsubmit = async (event) => {
  event.preventDefault();
  const fields = {
    name: $("billName").value.trim(), amount: Number($("billAmount").value),
    due: $("billRepeat").value === "seasonal" ? "" : $("billDue").value, repeat: $("billRepeat").value, note: $("billNote").value.trim(),
  };
  const change = editingBill
    ? changeItem("bills", editingBill, (list, i) => (list[i] = { ...list[i], ...fields }))
    : (d) => d.bills.push({ ...fields, payments: [] });
  if (await save(change, editingBill ? null : { rows: "#billRows tr", message: "New bill added" })) $("billDialog").close();
  else $("billError").textContent = $("status").textContent;
};

function openBillPay(bill) {
  payingBill = JSON.stringify(bill);
  $("billPayInfo").textContent = bill.name + (bill.due ? ", due " + showDate(bill.due) : ", no due date") +
    (bill.repeat === "none" ? "." : bill.due ? ". It then moves to the next due date." : ". It stays on the list for the next time.");
  $("billPayDate").value = todayText();
  $("billPayAmount").value = bill.amount;
  $("billPayNote").value = bill.note || ""; // the bill's note comes along, and can be changed
  $("billFromSavings").checked = true; // most bills are paid from savings, so this starts ticked
  setLocked($("billPayVia"), true, "Savings");
  $("billPayMethod").value = "";
  closeViaPlaces();
  closeMethodPlaces();
  $("billPayError").textContent = "";
  $("billPayDialog").showModal();
}

$("billPayForm").onsubmit = async (event) => {
  event.preventDefault();
  const payment = {
    date: $("billPayDate").value, amount: Number($("billPayAmount").value), note: $("billPayNote").value.trim(), added: Date.now(),
  };
  const fromSavings = $("billFromSavings").checked;
  payment.via = fromSavings ? "Savings" : $("billPayVia").value.trim();
  payment.method = $("billPayMethod").value.trim(); // what was actually used to pay (cash, card...)
  const change = (d) => {
    changeItem("bills", payingBill, (list, i) => {
      const bill = list[i];
      const pay = { ...payment, for: bill.due };
      if (fromSavings) { // also a withdrawal in Savings, tied to this payment so Undo can take it back
        pay.entry = newLink();
        d.entries.push({ date: payment.date, type: "OUT", amount: payment.amount, where: bill.name, note: payment.note, billPay: pay.entry });
      }
      bill.payments.push(pay);
      if (bill.repeat === "none") bill.paid = true;
      else if (bill.due) bill.due = nextDue(bill.due, bill.repeat);
    })(d);
  };
  if (await save(change, { rows: "#billPaidRows tr", message: "Payment recorded" })) $("billPayDialog").close();
  else $("billPayError").textContent = $("status").textContent;
};

const closeViaPlaces = placeBox($("billPayVia"), $("billPayViaToggle"), $("billPayViaList"),
  () => uniquePlaces([...data.bills.flatMap((b) => b.payments.map((p) => p.via || "")), "Savings"]));
$("billFromSavings").onchange = () => {
  setLocked($("billPayVia"), $("billFromSavings").checked, $("billFromSavings").checked ? "Savings" : "");
  closeViaPlaces();
};
follow($("billPayVia"), $("billFromSavings"), "Savings");
const METHODS = ["Cash", "Debit Card", "Credit Card", "Bank Transfer", "E-Wallet"];
const closeMethodPlaces = placeBox($("billPayMethod"), $("billPayMethodToggle"), $("billPayMethodList"),
  () => uniquePlaces([...METHODS, ...data.bills.flatMap((b) => b.payments.map((p) => p.method || ""))]));

$("billsToggle").onclick = () => {
  billsArchived = !billsArchived;
  renderBills();
};
$("addBillBtn").onclick = () => openBill(null);
$("billClose").onclick = () => $("billDialog").close();
$("billPayClose").onclick = () => $("billPayDialog").close();
styleSelect($("billRepeat"), "Repeat");

styleSelect($("debtType"), "Debt type");
styleSelect($("archiveMonth"), "Month archived");
styleSelect($("fType"), "Type");
styleSelect($("fPlace"), "Where");
styleSelect($("allowType"), "Type");
showView(location.hash.slice(1));

// ---- Overview and sidebar numbers ----
// A bill or debt counts for this month when it is due by the end of the month (late ones too); a debt with no due date counts every month
function figures() {
  const today = todayText();
  const month = today.slice(0, 7);
  const live = data.entries.filter((e) => !e.archived);
  const savings = live.reduce((sum, e) => sum + toCents(e.amount) * (e.type === "IN" ? 1 : -1), 0);
  const moves = data.allowance.filter((p) => !p.archived).flatMap((p) => p.transactions);
  const allowance = moveTotal(moves, "IN") - moveTotal(moves, "OUT");
  const unpaid = data.bills.filter((b) => !b.archived && !b.paid);
  const billsDue = unpaid.filter((b) => b.due && b.due <= month + "-31").sort((x, y) => x.due.localeCompare(y.due));
  const bills = billsDue.reduce((sum, b) => sum + toCents(b.amount), 0);
  const open = data.debts.filter((d) => !d.archived && leftCents(d) > 0);
  const urgentBills = unpaid.filter((b) => b.due && daysUntil(b.due, today) <= DUE_SOON_DAYS).length; // overdue ones count too
  const urgentCredit = data.credit.filter((k) => creditUrgent(k, today)).length;
  const urgentDebts = open.filter((d) => d.due && daysUntil(d.due, today) <= DUE_SOON_DAYS).length;
  const debts = (type) => open.filter((d) => d.type === type && (!d.due || d.due <= month + "-31"));
  const left = (type) => debts(type).reduce((sum, d) => sum + leftCents(d), 0);
  const allOwe = open.filter((d) => d.type === "OWE").reduce((sum, d) => sum + leftCents(d), 0);
  const credit = data.credit.filter((k) => !k.archived).reduce((sum, k) => sum + Math.max(0, creditOwed(k)), 0);
  return { today, month, live, savings, allowance, bills, credit, billsDue, urgentBills, urgentDebts, urgentCredit, owe: left("OWE"), owed: left("OWED"), allOwe, debts };
}

function renderOverview() {
  const f = figures();
  const net = f.savings + f.allowance - f.bills - f.owe + f.owed - f.credit;
  $("ovNet").textContent = signed(net);
  $("ovNet").className = net < 0 ? "negative" : "";
  const parts = [["Savings", f.savings], ["Allowance Bank", f.allowance], ["Bills Due This Month", -f.bills], ["You Owe This Month", -f.owe], ["Owed to You This Month", f.owed], ["Credit Owed", -f.credit]];
  $("ovParts").replaceChildren(...parts.map(([name, cents]) => {
    const li = make("li");
    li.append(make("span", "", name), make("b", cents < 0 ? "money-out" : "money-in", signed(cents)));
    return li;
  }));

  // The last six months, oldest first
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(f.today.slice(0, 7), i - 5));
  const short = (ym) => monthDate(ym).toLocaleDateString("en-US", { month: "short" }) + (ym.endsWith("-01") ? " '" + ym.slice(2, 4) : ""); // January shows the new year
  const monthYear = (ym) => monthDate(ym).toLocaleDateString("en-US", { month: "short", year: "numeric" });
  $("chRange1").textContent = $("chRange2").textContent = monthYear(months[0]) + " to " + monthYear(months[5]);
  const inOf = (ym, type) => f.live.filter((e) => e.type === type && e.date.startsWith(ym)).reduce((sum, e) => sum + toCents(e.amount), 0);
  const balances = months.map((ym) => f.live.filter((e) => e.date.slice(0, 7) <= ym)
    .reduce((sum, e) => sum + toCents(e.amount) * (e.type === "IN" ? 1 : -1), 0));
  $("chBalanceNow").textContent = signed(f.savings);
  $("chBalanceNow").className = "balance-now" + (f.savings < 0 ? " money-out" : "");
  drawLine($("chBalance"), months.map(short), balances);
  drawBars($("chFlow"), months.map(short), months.map((ym) => inOf(ym, "IN")), months.map((ym) => inOf(ym, "OUT")));

  const month = f.today.slice(0, 7);
  const budget = data.budgets.find((b) => b.month === month);
  $("chRange3").textContent = $("chRange4").textContent = $("chRange5").textContent = $("chRange6").textContent = monthName(month);
  if (!budget) $("chBudget").replaceChildren(make("p", "muted", "No budget for this month yet."));
  else {
    const rows = budget.categories.map((c) => ({ name: c.name, limit: toCents(c.limit),
      spent: budget.expenses.filter((e) => !e.archived && e.category === c.name).reduce((sum, e) => sum + toCents(e.amount), 0) }));
    const { budgeted, spent } = budgetFigures(budget);
    $("chBudget").replaceChildren(...rows.map((r) => meter(r.name, r.spent, r.limit, signed(r.spent) + " of " + signed(r.limit))),
      make("p", "muted", "Altogether " + signed(spent) + " of " + signed(budgeted) + (spent > budgeted ? ", over budget." : ".")));
    if (budget.allowanceLinked) { // the allowance counts in this month's budget, so it gets its own bar
      const bank = allowanceFlow(month);
      $("chBudget").prepend(meter("Allowance", bank.spent, bank.available, signed(bank.spent) + " of " + signed(bank.available)));
    }
    if (!rows.length) $("chBudget").prepend(make("p", "muted", "This budget has no categories."));
  }

  const debtBar = (label, type) => {
    const list = f.debts(type);
    const total = list.reduce((sum, d) => sum + toCents(d.amount), 0);
    const paid = list.reduce((sum, d) => sum + Math.min(paidCents(d), toCents(d.amount)), 0);
    return meter(label, paid, total, total ? signed(total - paid) + " left of " + signed(total) : "Nothing this month", false);
  };
  $("chDebt").replaceChildren(debtBar("You owe", "OWE"), debtBar("Owed to you", "OWED"));
  $("chDebt").append(make("p", "muted", "Debts due this month or with no due date. The bar shows how much has been paid back."));

  const flow = allowanceFlow(month); // like the budget: what was carried in plus what came this month, against what was spent this month
  const received = moveTotal(data.allowance.filter((p) => !p.archived).flatMap((p) => p.transactions).filter((m) => !m.transfer && m.date.startsWith(month)), "IN");
  const bankLine = make("p", "big");
  bankLine.append(document.createTextNode("Bank: "), make("b", f.allowance < 0 ? "money-out" : "money-in", signed(f.allowance)));
  $("chAllow").replaceChildren(bankLine, meter("Spent", flow.spent, flow.available, signed(flow.spent) + " of " + signed(flow.available) + " available"),
    make("p", "muted", "Available is " + signed(flow.available - received) + " carried over plus " + signed(received) + " received this month."));
  const shown = f.billsDue.slice(0, 6);
  $("chBills").replaceChildren(...shown.map((b) => {
    const li = make("li");
    const late = b.due < f.today;
    li.append(make("span", "", b.name + " · " + showDate(b.due) + (late ? " (overdue)" : "")), make("b", late ? "money-out" : "", signed(toCents(b.amount))));
    return li;
  }));
  if (f.billsDue.length > shown.length) $("chBills").append(make("li", "muted", "and " + (f.billsDue.length - shown.length) + " more"));
  if (!shown.length) $("chBills").append(make("li", "muted", "Nothing due this month."));

  // Sidebar: a number under each name, and a red ! on Bills and Debt when something is due soon or late
  const budgetNow = budget ? budgetFigures(budget) : null;
  const nav = {
    overview: signed(net), savings: signed(f.savings), allowance: signed(f.allowance),
    budget: budgetNow ? (budgetNow.spent > budgetNow.budgeted ? "Over by " + signed(budgetNow.spent - budgetNow.budgeted) : signed(budgetNow.budgeted - budgetNow.spent) + " left") : "No budget",
    bills: f.urgentBills ? f.urgentBills + " due soon" : "All clear", debt: f.urgentDebts ? f.urgentDebts + " due soon" : "Owe " + signed(f.allOwe),
    credit: data.credit.some((k) => !k.archived) ? (f.urgentCredit ? f.urgentCredit + " due soon" : signed(data.credit.filter((k) => !k.archived).reduce((sum, k) => sum + toCents(k.limit) - creditUsed(k), 0)) + " available") : "No cards",
  };
  for (const [key, text] of Object.entries(nav)) $("nav-" + key).textContent = text;
  $("navBillsDot").hidden = !f.urgentBills;
  $("navDebtDot").hidden = !f.urgentDebts;
  $("navCreditDot").hidden = !f.urgentCredit;
  showSidebar(); // refreshes the tooltips used when the sidebar is collapsed
}

// One horizontal bar: how much of a limit is used
function meter(name, value, limit, text, warn = true) {
  const box = make("div", "meter");
  const head = make("div", "meter-head");
  head.append(make("span", "", name), make("small", "muted", text));
  const track = make("div", "track");
  const fill = make("div", "fill" + (warn && value > limit ? " over" : ""));
  fill.style.width = (limit > 0 ? Math.min(100, (value / limit) * 100) : value > 0 ? 100 : 0) + "%";
  track.append(fill);
  box.append(head, track);
  return box;
}

const SVG = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}, text = "") {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text) el.textContent = text;
  return el;
}
// Shared frame: a 480x200 drawing with the zero line and month names underneath
function chartFrame(box, labels, low, high) {
  const svg = svgEl("svg", { viewBox: "0 0 480 200", role: "img", class: "chart" });
  const x = (i) => 30 + (i + 0.5) * (430 / labels.length);
  const y = (v) => 170 - ((v - low) / ((high - low) || 1)) * 125; // room above for the value label
  svg.append(svgEl("line", { x1: 20, x2: 470, y1: y(0), y2: y(0), class: "axis" }));
  labels.forEach((name, i) => svg.append(svgEl("text", { x: x(i), y: 192, class: "tick", "text-anchor": "middle" }, name)));
  box.replaceChildren(svg);
  return { svg, x, y };
}
function drawLine(box, labels, values) {
  const { svg, x, y } = chartFrame(box, labels, Math.min(0, ...values), Math.max(0, ...values));
  const path = values.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
  svg.append(svgEl("path", { d: path, class: "line" }));
  values.forEach((v, i) => {
    const dot = svgEl("circle", { cx: x(i), cy: y(v), r: 4.5, class: "dot" });
    dot.append(svgEl("title", {}, labels[i] + ": " + signed(v)));
    svg.append(dot);
  });
}
function drawBars(box, labels, ins, outs) {
  const { svg, x, y } = chartFrame(box, labels, 0, Math.max(...ins, ...outs));
  const width = Math.min(22, 200 / labels.length);
  [[ins, "in", -width], [outs, "out", 0]].forEach(([values, kind, shift]) => values.forEach((v, i) => {
    const bar = svgEl("rect", { x: x(i) + shift, y: Math.min(y(v), y(0) - 1), width, height: Math.max(1, y(0) - y(v)), rx: 3, class: "bar " + kind });
    bar.append(svgEl("title", {}, labels[i] + " " + (kind === "in" ? "deposits" : "withdrawals") + ": " + signed(v)));
    svg.append(bar);
  }));
}

// A page left open past midnight must not keep yesterday's "today" (Active and ended labels, transfers)
let shownDay = todayText();
setInterval(() => {
  if (todayText() === shownDay) return;
  shownDay = todayText();
  if (!$("app").hidden) render();
}, 60000);

autoLoad();
