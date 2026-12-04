// Database format (any .json file the app opens or creates):
//   {
//     "goal": 30000, "goalNote": "Laptop",
//     "entries":   [{ "date", "type": "IN" | "OUT", "amount", "where", "note" }],
//     "debts":     [{ "type": "OWE" | "OWED", "person", "amount", "date", "due", "note",
//                     "payments": [{ "date", "amount", "note" }] }],
//     "allowance": [{ "start", "end", "note",
//                     "transactions": [{ "date", "type": "IN" | "OUT", "amount", "what", "note" }] }],
//     "budgets":   [{ "name", "limit" }],                       (a monthly limit per category)
//     "expenses":  [{ "date", "category", "amount", "note" }]
//   }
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
let allowArchived = false;
let expenseArchived = false;
let editing = null; // the entry being edited, or null when adding

const $ = (id) => document.getElementById(id);
const canWrite = "showOpenFilePicker" in window;
const jsonTypes = [{ description: "JSON file", accept: { "application/json": [".json"] } }];
const toCents = (n) => Math.round(n * 100);
const todayText = () => new Date().toLocaleDateString("en-CA"); // local date as YYYY-MM-DD
const peso = (n) => "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
let dateFormat = "iso";
try {
  const saved = localStorage.getItem("dateFormat");
  if (Object.hasOwn(DATE_FORMATS, saved)) dateFormat = saved;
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
    if (e.archived === true) entry.archived = true;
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
  const budgets = check(db.budgets, "budgets", (c) => typeof c.name === "string" && c.name.trim() !== "" && money(c.limit));
  const expenses = check(db.expenses, "expenses", (e) => typeof e.date === "string" && typeof e.category === "string" && money(e.amount));
  return { goal: Number(db.goal), goalNote: String(db.goalNote || ""), entries, debts, allowance, budgets, expenses };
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
  showArchived = debtArchived = allowArchived = false;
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
async function save(change) {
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

function render() {
  // Archived entries do not count toward the balance
  const cents = data.entries.filter((e) => !e.archived).reduce(
    (sum, e) => sum + Math.round(e.amount * 100) * (e.type === "IN" ? 1 : -1), 0);
  const balance = cents / 100;

  $("app").hidden = false;
  renderDebts();
  renderAllowance();
  renderBudget();
  $("balance").textContent = peso(balance);
  $("progress").value = data.goal ? Math.max(0, Math.min(100, (balance / data.goal) * 100)) : 0;
  $("goalText").textContent = !data.goal ? "No goal set yet."
    : balance >= data.goal ? "Goal of " + peso(data.goal) + " reached!"
    : peso(data.goal - balance) + " left to reach " + peso(data.goal);
  $("goalReason").textContent = data.goalNote || "";
  $("goalReason").hidden = !data.goalNote;

  const archivedCount = data.entries.filter((e) => e.archived).length;
  $("historyTitle").textContent = showArchived ? "Archived" : "History";
  $("archiveToggle").textContent = showArchived ? "Back to history" : "Archived (" + archivedCount + ")";
  $("addBtn").hidden = showArchived;

  $("rows").replaceChildren();
  data.entries.filter((e) => Boolean(e.archived) === showArchived)
    .reverse() // newest added on top
    .forEach((e) => {
      const row = $("rows").insertRow();
      row.className = e.type === "IN" ? "in" : "out";
      const kind = e.type === "IN" ? "Deposit" : "Withdraw";
      [showDate(e.date), kind, (e.type === "IN" ? "+" : "−") + peso(e.amount), e.where, e.note]
        .forEach((value) => (row.insertCell().textContent = value));

      wrapText(row.cells[3], "name-cell");
      wrapText(row.cells[4], "note-cell");
      const summary = kind + " of " + peso(e.amount) + " on " + showDate(e.date);
      const key = JSON.stringify(e);
      const edit = (apply) => changeItem("entries", key, apply);
      const cell = row.insertCell();
      cell.className = "row-actions";
      if (!showArchived) {
        cell.append(actionButton("Edit", "small", () => openEntry(e)),
          actionButton("Archive", "small", () => ask("Archive entry?",
          summary + " will be hidden and no longer counted in your balance.", "Archive", false,
          edit((list, i) => (list[i].archived = true)))));
      } else {
        cell.append(
          actionButton("Unarchive", "small", () => ask("Unarchive entry?",
            summary + " will return to your history and balance.", "Unarchive", false,
            edit((list, i) => delete list[i].archived))),
          actionButton("Delete", "small delete", () => ask("Delete permanently?",
            summary + " will be deleted. This cannot be undone.", "Delete", true,
            edit((list, i) => list.splice(i, 1)))));
      }
    });
}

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
  render();
};

$("gearBtn").onclick = () => $("settingsDialog").showModal();
$("settingsClose").onclick = () => $("settingsDialog").close();
$("resetBtn").onclick = () => {
  $("settingsDialog").close();
  const name = serverName || (fileHandle && fileHandle.name) || "savings_db.json";
  ask("Reset database?", "All savings, debts, allowance and budget in " + name + " will be erased. This cannot be undone.",
    "Reset", true, (d) => {
      d.goal = 0;
      d.goalNote = "";
      d.entries = [];
      d.debts = [];
      d.allowance = [];
      d.budgets = [];
      d.expenses = [];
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

$("goalForm").onsubmit = async (event) => {
  event.preventDefault();
  const goal = Number($("goal").value);
  const goalNote = $("goalNote").value.trim();
  if (await save((d) => Object.assign(d, { goal, goalNote }))) event.target.reset();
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
  closePlaces();
  $("entryDialog").showModal();
}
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
  () => uniquePlaces(data.entries.map((e) => e.where)));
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
  const change = editing
    ? changeItem("entries", editing, (list, i) => (list[i] = entry))
    : (d) => d.entries.push(entry);
  if (await save(change)) $("entryDialog").close();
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
styleSelect($("dateFormat"), "Date display");

// ---- Sidebar ----
const VIEWS = { savings: "Savings Tracker", debt: "Debt Tracker", allowance: "Allowance Tracker", budget: "Budget Tracker" };

function showView(name) {
  if (!Object.hasOwn(VIEWS, name)) name = "savings";
  for (const key of Object.keys(VIEWS)) $("view-" + key).hidden = key !== name;
  $("viewTitle").textContent = VIEWS[name];
  document.querySelectorAll(".sidebar button").forEach((b) =>
    b.toggleAttribute("aria-current", b.dataset.view === name));
  history.replaceState(null, "", "#" + name); // stays on this page after a reload
  sizePeriods();
}
document.querySelectorAll(".sidebar button").forEach((b) => (b.onclick = () => showView(b.dataset.view)));

// ---- Shared list helpers ----
// Change or remove one item, found by its exact content
function changeItem(listName, key, apply) {
  return (d) => {
    const i = d[listName].findIndex((x) => JSON.stringify(x) === key);
    if (i === -1) throw new Error("That entry changed. Reload the page.");
    apply(d[listName], i);
  };
}

function addRow(body, values) {
  const row = $(body).insertRow();
  values.forEach((value) => (row.insertCell().textContent = value));
  const cell = row.insertCell();
  cell.className = "row-actions";
  return { row, cell };
}

// Archive for active items; Unarchive and Delete for archived ones
function archiveButtons(listName, item, summary) {
  const key = JSON.stringify(item);
  const change = (apply) => changeItem(listName, key, apply);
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
  " (" + peso(Number(d.amount)) + ")";
let editingDebt = null;
let payingDebt = null;

function renderDebts() {
  const total = (type) => data.debts.filter((d) => !d.archived && d.type === type)
    .reduce((sum, d) => sum + Math.max(0, leftCents(d)), 0) / 100;
  $("totalOwe").textContent = peso(total("OWE"));
  $("totalOwed").textContent = peso(total("OWED"));
  listHeader(data.debts, debtArchived, "debtTitle", "Debts", "debtToggle", "addDebtBtn");

  $("debtRows").replaceChildren();
  $("paidRows").replaceChildren();
  $("paidSection").hidden = debtArchived; // the archive is a single list
  data.debts.filter((d) => Boolean(d.archived) === debtArchived)
    .reverse() // newest added on top
    .forEach((d) => {
      const left = leftCents(d);
      const overdue = left > 0 && d.due !== "" && d.due < todayText();
      const paid = left <= 0 && !debtArchived; // listed under "Fully paid"
      const { row, cell } = addRow(paid ? "paidRows" : "debtRows", [
        paid ? showDate(d.date) : d.due ? showDate(d.due) + (overdue ? " (overdue)" : "") : "No due date",
        d.type === "OWE" ? "I owe" : "Owes me", d.person,
        peso(Number(d.amount)), left > 0 ? (d.type === "OWE" ? "−" : "+") + peso(left / 100) : "Paid", d.note || ""]);
      row.cells[3].className = left > 0 ? "debt-amount unpaid" : "debt-amount";
      wrapText(row.cells[2], "name-cell");
      wrapText(row.cells[5], "note-cell");
      row.cells[4].className = left <= 0 ? "debt-paid" : d.type === "OWE" ? "debt-left" : "debt-coming";
      if (overdue) row.className = "overdue";
      cell.append(actionButton(left > 0 && !d.archived ? "Pay" : "Payments", "small", () => openPayments(d)));
      if (!d.archived) cell.append(actionButton("Edit", "small", () => openDebt(d)));
      cell.append(...archiveButtons("debts", d, debtSummary(d)));
    });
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
    return fail("The amount is less than what is already paid (" + peso(paidCents(previous) / 100) + ").");
  }
  const change = previous
    ? changeItem("debts", editingDebt, (list, i) => (list[i] = { ...list[i], ...fields }))
    : (d) => d.debts.push({ ...fields, payments: [] });
  if (await save(change)) $("debtDialog").close();
  else fail($("status").textContent);
};

function openPayments(debt) {
  payingDebt = JSON.stringify(debt);
  const left = leftCents(debt);
  $("payInfo").textContent = debtSummary(debt) + ". Remaining: " + peso(Math.max(0, left) / 100);
  $("payForm").hidden = left <= 0 || Boolean(debt.archived); // archived: history only
  $("payAmount").value = "";
  $("payAmount").max = (left / 100).toFixed(2); // cannot pay more than what is left
  $("payDate").value = todayText();
  $("payNote").value = "";
  $("payError").textContent = "";
  $("payList").replaceChildren(...debt.payments.map((p, index) => {
    const item = document.createElement("li");
    const text = peso(Number(p.amount)) + " on " + showDate(p.date);
    const info = document.createElement("div");
    info.append(make("b", "", peso(Number(p.amount))), " on " + showDate(p.date));
    if (p.note) {
      const note = document.createElement("small");
      note.textContent = p.note;
      info.append(note);
    }
    item.append(info);
    if (!debt.archived) item.append(actionButton("Remove", "small delete", () => {
      const position = data.debts.findIndex((x) => JSON.stringify(x) === payingDebt);
      ask("Remove payment?", "The payment of " + text + " will be removed.", "Remove", true,
        changeItem("debts", payingDebt, (list, i) => list[i].payments.splice(index, 1)),
        () => openPayments(data.debts[position])); // refresh the list underneath
    }));
    return item;
  }).reverse()); // newest payment on top
  if (!debt.payments.length) $("payList").append(make("li", "muted", "No payments yet."));
  if (!$("payDialog").open) $("payDialog").showModal();
}

$("payForm").onsubmit = async (event) => {
  event.preventDefault();
  const payment = { date: $("payDate").value, amount: Number($("payAmount").value), note: $("payNote").value.trim() };
  const change = changeItem("debts", payingDebt, (list, i) => list[i].payments.push(payment));
  if (await save(change)) $("payDialog").close();
  else $("payError").textContent = $("status").textContent;
};

// ---- Allowance: one box per period ----
let editingPeriod = null;
let movePeriod = null; // the period receiving or spending
let editingMove = null; // position of the record being edited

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
  const box = make("article", "card period" + (expanded ? " expanded" : ""));
  // Only an indicator, sitting on the top border: an ended period can still be changed
  const daysOver = Math.round((Date.parse(todayText()) - Date.parse(p.end)) / 86400000);
  if (daysOver > 0) {
    box.append(make("span", "ended", "Period ended " + (daysOver === 1 ? "yesterday" : daysOver + "d ago")));
  }
  box.append(make("h3", "", periodName(p)));
  if (p.note) box.append(make("small", "muted", p.note));
  box.append(make("strong", "period-left" + (received < spent ? " negative" : ""), peso((received - spent) / 100)),
    make("small", "muted", "Received " + peso(received / 100) + " · Spent " + peso(spent / 100)));

  if (!p.archived) {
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
      (m.type === "IN" ? "+" : "−") + peso(Number(m.amount)));
    item.append(info, amount);
    if (!p.archived) {
      item.append(actionButton("Edit", "small", () => openMove(p, m.type, index)),
        actionButton("✕", "small delete", () => ask("Remove record?",
          m.what + " (" + peso(Number(m.amount)) + ") will be removed.", "Remove", true,
          changeItem("allowance", key, (all, i) => all[i].transactions.splice(index, 1)))));
      item.lastChild.setAttribute("aria-label", "Remove");
    }
    return item;
  }).reverse().forEach((item) => list.append(item)); // newest on top
  box.append(list);

  const actions = make("div", "period-actions");
  if (!expanded) actions.append(actionButton("View", "small", () => openView(p)));
  if (!p.archived) actions.append(actionButton("Edit period", "small", () => openPeriod(p)));
  if (!expanded) actions.append(...archiveButtons("allowance", p, "The period " + periodName(p))); // not from the big view
  box.append(actions);
  return box;
}

function renderAllowance() {
  const moves = data.allowance.filter((p) => !p.archived).flatMap((p) => p.transactions);
  const received = moveTotal(moves, "IN");
  const spent = moveTotal(moves, "OUT");
  $("allowIn").textContent = peso(received / 100);
  $("allowOut").textContent = peso(spent / 100);
  $("allowLeft").textContent = peso((received - spent) / 100);
  listHeader(data.allowance, allowArchived, "allowTitle", "Allowance", "allowToggle", "addAllowBtn");

  const boxes = data.allowance.filter((p) => Boolean(p.archived) === allowArchived)
    .reverse() // newest added first
    .map(periodBox);
  $("allowBoxes").replaceChildren(...boxes);
  if (!boxes.length) $("allowBoxes").append(make("p", "muted", allowArchived ? "Nothing archived." : "No periods yet."));
  sizePeriods();
  refreshView();
}

// The big view of one period, kept up to date while it is open
let viewing = -1; // position of that period in the list
function openView(period) {
  viewing = data.allowance.indexOf(period);
  $("viewDialog").showModal();
  refreshView();
}

function refreshView() {
  if (!$("viewDialog").open) return;
  const period = data.allowance[viewing];
  if (period) $("viewBody").replaceChildren(periodBox(period, true));
  else $("viewDialog").close();
}
$("viewClose").onclick = () => $("viewDialog").close();

// Boxes reach from where they start to a small gap above the bottom of the screen
function sizePeriods() {
  const list = $("allowBoxes");
  if (!list.offsetParent) return; // not on screen, so it cannot be measured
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
  if (await save(change)) $("periodDialog").close();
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
  closeAllowPlaces();
  $("allowDialog").showModal();
}

$("allowForm").onsubmit = async (event) => {
  event.preventDefault();
  const move = {
    date: $("allowDate").value, type: $("allowType").value, amount: Number($("allowAmount").value),
    what: $("allowFor").value.trim(), note: $("allowNote").value.trim(),
  };
  const change = changeItem("allowance", movePeriod, (all, i) => {
    if (editingMove === null) all[i].transactions.push(move);
    else all[i].transactions[editingMove] = move;
  });
  if (await save(change)) $("allowDialog").close();
  else $("allowError").textContent = $("status").textContent;
};
$("periodClose").onclick = () => $("periodDialog").close();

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
// ---- Budget: a monthly limit for each category, and the expenses counted against it ----
let budgetMonth = todayText().slice(0, 7); // the month shown, as YYYY-MM
let editingCategory = null;
let editingExpense = null;

const monthDate = (ym, by = 0) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + by, 1);
const monthName = (ym) => monthDate(ym).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const shiftMonth = (ym, by) => { const d = monthDate(ym, by); return d.getFullYear() + "-" + pad(d.getMonth() + 1); };
const signed = (cents) => (cents < 0 ? "−" : "") + peso(Math.abs(cents) / 100);

function renderBudget() {
  const inMonth = data.expenses.filter((e) => e.date.startsWith(budgetMonth));
  const counted = inMonth.filter((e) => !e.archived);
  const spentIn = (name) => counted.filter((e) => e.category === name).reduce((sum, e) => sum + toCents(e.amount), 0);
  const budgeted = data.budgets.reduce((sum, c) => sum + toCents(c.limit), 0);
  const spent = counted.reduce((sum, e) => sum + toCents(e.amount), 0);
  $("budgetMonth").textContent = monthName(budgetMonth);
  $("budgetTotal").textContent = peso(budgeted / 100);
  $("budgetSpent").textContent = peso(spent / 100);
  $("budgetLeft").textContent = signed(budgeted - spent);
  $("budgetLeft").className = spent > budgeted ? "negative" : "";

  // One row per category; spending in a removed category still shows, without a budget
  $("categoryRows").replaceChildren();
  const line = (name, category) => {
    const used = spentIn(name);
    const limit = category ? toCents(category.limit) : null;
    const { row, cell } = addRow("categoryRows", [name + (category ? "" : " (no budget)"), peso(used / 100),
      category ? peso(limit / 100) : "—", category ? signed(limit - used) : "—", ""]);
    wrapText(row.cells[0], "name-cell");
    if (!category) return;
    row.cells[3].className = used > limit ? "money-out" : "money-in";
    const usage = make("div", "usage");
    const bar = document.createElement("progress");
    bar.max = limit;
    bar.value = used;
    bar.className = used > limit ? "over" : "";
    usage.append(bar, make("small", "", Math.round((used / limit) * 100) + "%"));
    row.cells[4].append(usage);
    const key = JSON.stringify(category);
    cell.append(actionButton("Edit", "small", () => openCategory(category)),
      actionButton("Remove", "small delete", () => ask("Remove category?",
        name + " will be removed from the budget. Its expenses are kept and show as having no budget.", "Remove", true,
        changeItem("budgets", key, (list, i) => list.splice(i, 1)))));
  };
  [...data.budgets].reverse().forEach((c) => line(c.name, c)); // newest on top
  const known = new Set(data.budgets.map((c) => c.name));
  [...new Set(counted.map((e) => e.category))].filter((name) => !known.has(name)).forEach((name) => line(name, null));

  listHeader(inMonth, expenseArchived, "expenseTitle", "Expenses", "expenseToggle", "addExpenseBtn");
  $("addExpenseBtn").disabled = !data.budgets.length;
  $("addExpenseBtn").title = data.budgets.length ? "" : "Add a category first";
  $("expenseRows").replaceChildren();
  inMonth.filter((e) => Boolean(e.archived) === expenseArchived)
    .reverse() // newest added on top
    .forEach((e) => {
      const { row, cell } = addRow("expenseRows", [showDate(e.date), e.category, "−" + peso(Number(e.amount)), e.note || ""]);
      row.className = "out";
      wrapText(row.cells[1], "name-cell");
      wrapText(row.cells[3], "note-cell");
      if (!e.archived) cell.append(actionButton("Edit", "small", () => openExpense(e)));
      cell.append(...archiveButtons("expenses", e, "The " + peso(Number(e.amount)) + " expense for " + e.category));
    });
}

$("monthPrev").onclick = () => { budgetMonth = shiftMonth(budgetMonth, -1); renderBudget(); };
$("monthNext").onclick = () => { budgetMonth = shiftMonth(budgetMonth, 1); renderBudget(); };
$("expenseToggle").onclick = () => {
  expenseArchived = !expenseArchived;
  renderBudget();
};

function openCategory(category) {
  editingCategory = category ? JSON.stringify(category) : null;
  $("categoryFormTitle").textContent = category ? "Edit category" : "Add category";
  $("categorySubmit").textContent = category ? "Save changes" : "Add";
  $("categoryName").value = category ? category.name : "";
  $("categoryLimit").value = category ? category.limit : "";
  $("categoryError").textContent = "";
  $("categoryDialog").showModal();
}

$("categoryForm").onsubmit = async (event) => {
  event.preventDefault();
  const fields = { name: $("categoryName").value.trim(), limit: Number($("categoryLimit").value) };
  const old = editingCategory ? JSON.parse(editingCategory) : null;
  const change = (d) => {
    if (d.budgets.some((c) => c.name.toLowerCase() === fields.name.toLowerCase() && (!old || c.name !== old.name))) {
      throw new Error("There is already a category with that name.");
    }
    if (!old) return d.budgets.push(fields);
    changeItem("budgets", editingCategory, (list, i) => (list[i] = fields))(d);
    d.expenses.forEach((e) => { if (e.category === old.name) e.category = fields.name; }); // keep them together
  };
  if (await save(change)) $("categoryDialog").close();
  else $("categoryError").textContent = $("status").textContent;
};

function openExpense(expense) {
  editingExpense = expense ? JSON.stringify(expense) : null;
  $("expenseFormTitle").textContent = expense ? "Edit expense" : "Add expense";
  $("expenseSubmit").textContent = expense ? "Save changes" : "Add";
  const names = data.budgets.map((c) => c.name);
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
  const expense = {
    date: $("expenseDate").value, category: $("expenseCategory").value,
    amount: Number($("expenseAmount").value), note: $("expenseNote").value.trim(),
  };
  const change = editingExpense
    ? changeItem("expenses", editingExpense, (list, i) => (list[i] = expense))
    : (d) => d.expenses.push(expense);
  if (await save(change)) $("expenseDialog").close();
  else $("expenseError").textContent = $("status").textContent;
};

$("addCategoryBtn").onclick = () => openCategory(null);
$("addExpenseBtn").onclick = () => openExpense(null);
$("categoryClose").onclick = () => $("categoryDialog").close();
$("expenseClose").onclick = () => $("expenseDialog").close();
styleSelect($("expenseCategory"), "Category");

styleSelect($("debtType"), "Debt type");
styleSelect($("allowType"), "Type");
showView(location.hash.slice(1));

autoLoad();
