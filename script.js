// Database format (savings_db.json):
//   { "goal": 30000, "entries": [ { "date": "2026-12-01", "type": "IN",
//     "amount": 2500, "where": "Bank", "note": "Payday" } ] }

let data = { goal: 0, entries: [] };
let fileHandle = null; // set only when the browser can write to the file directly
let fromFolder = false; // true when auto-loaded from the folder but not yet connected for saving
let loaded = false;
let openName = ""; // file name of the open database
let serverName = null; // database file in use when running through server.py
let serverMode = false;
let showArchived = false;
let savedPlaces = [];
let editing = null; // the entry being edited, or null when adding

const $ = (id) => document.getElementById(id);
const canWrite = "showOpenFilePicker" in window;
const jsonTypes = [{ description: "JSON file", accept: { "application/json": [".json"] } }];
const openTypes = [{ description: "Savings database", accept: { "application/json": [".json"], "text/plain": [".txt"] } }];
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
  return { goal: Number(db.goal), entries };
}

// Reads the old savings_db.txt, only used to convert it
function parseOldText(text) {
  const db = { goal: 0, entries: [] };
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim() || line.startsWith("#")) return;
    const [kind, ...f] = line.split("|");
    if (kind === "GOAL") db.goal = Number(f[0]);
    // Anything after the 4th "|" stays part of the note
    else if (kind === "ENTRY") db.entries.push({ date: f[0], type: f[1], amount: f[2], where: f[3], note: f.slice(4).join("|") });
    else throw new Error("Cannot read line " + (i + 1) + ": " + line);
  });
  return parse(JSON.stringify(db));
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
  showArchived = false;
  render();
  $("gearBtn").hidden = false;
  $("convertBtn").hidden = true;
  showCurrent(serverMode ? serverName : fileHandle ? fileHandle.name : openName || "savings_db.json");
}

async function writeFile(text) {
  const stream = await fileHandle.createWritable();
  await stream.write(text);
  await stream.close();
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

// Apply a change, then save it to the text file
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
      $("status").textContent = "";
    } else {
      const stream = await handle.createWritable();
      await stream.write(serialize(next));
      await stream.close();
      fileHandle = handle;
      fromFolder = false;
      remember(handle);
      showCurrent(handle.name);
      $("status").textContent = "";
    }
    data = next;
    render();
    return true;
  } catch (err) {
    $("status").textContent = "Not saved. " + err.message;
    return false;
  }
}

// One pop-up for every confirmation
function ask(title, text, label, danger, change) {
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = text;
  $("confirmError").textContent = "";
  $("okBtn").textContent = label;
  $("okBtn").className = danger ? "danger" : "";
  $("okBtn").onclick = async () => {
    $("okBtn").disabled = true;
    if (await save(change)) $("confirmDialog").close();
    else $("confirmError").textContent = $("status").textContent;
    $("okBtn").disabled = false;
  };
  $("confirmDialog").showModal();
}

function actionButton(label, className, onclick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.className = className;
  btn.onclick = onclick;
  return btn;
}

function render() {
  // Archived entries do not count toward the balance
  const cents = data.entries.filter((e) => !e.archived).reduce(
    (sum, e) => sum + Math.round(e.amount * 100) * (e.type === "IN" ? 1 : -1), 0);
  const balance = cents / 100;

  $("app").hidden = false;
  $("balance").textContent = peso(balance);
  $("progress").value = data.goal ? Math.max(0, Math.min(100, (balance / data.goal) * 100)) : 0;
  $("goalText").textContent = !data.goal ? "No goal set yet."
    : balance >= data.goal ? "Goal of " + peso(data.goal) + " reached!"
    : peso(data.goal - balance) + " left to reach " + peso(data.goal);

  const archivedCount = data.entries.filter((e) => e.archived).length;
  $("historyTitle").textContent = showArchived ? "Archived" : "History";
  $("archiveToggle").textContent = showArchived ? "Back to history" : "Archived (" + archivedCount + ")";
  $("addBtn").hidden = showArchived;

  // Suggest each saved "Where" once, ignoring capital letters (first spelling wins)
  const places = new Map(data.entries.filter((e) => e.where.trim()).reverse()
    .map((e) => [e.where.trim().toLowerCase(), e.where.trim()]));
  savedPlaces = [...places.values()].sort((a, b) => a.localeCompare(b));

  $("rows").replaceChildren();
  // Newest date first
  data.entries.filter((e) => Boolean(e.archived) === showArchived)
    .reverse() // same date: the one added last goes on top
    .sort((a, b) => b.date.localeCompare(a.date))
    .forEach((e) => {
      const row = $("rows").insertRow();
      row.className = e.type === "IN" ? "in" : "out";
      const kind = e.type === "IN" ? "Deposit" : "Withdraw";
      [showDate(e.date), kind, peso(e.amount), e.where, e.note]
        .forEach((value) => (row.insertCell().textContent = value));

      const summary = kind + " of " + peso(e.amount) + " on " + showDate(e.date);
      const key = JSON.stringify(e);
      const edit = (apply) => (d) => {
        const i = d.entries.findIndex((x) => JSON.stringify(x) === key);
        if (i === -1) throw new Error("That entry changed. Reload the page.");
        apply(d.entries, i);
      };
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
  const old = !text.trim().startsWith("{");
  const db = old ? parseOldText(text) : parse(text);
  data = db;
  fileHandle = old ? null : handle; // never write JSON into the old .txt
  fromFolder = false;
  openName = name;
  if (old) {
    loaded = true;
    $("app").hidden = true;
    $("gearBtn").hidden = true;
    showCurrent(name);
    $("convertBtn").hidden = false;
  } else {
    showLoaded();
    remember(handle);
  }
  $("status").textContent = old ? "Old text database. Click Convert to .json to continue." : "";
}

function showError(err) {
  if (err.name === "AbortError") return; // user pressed Cancel
  $("status").textContent = err.message;
}

// With server.py, a file picked from anywhere is copied into the app folder
async function importToServer(file) {
  const text = await file.text();
  const db = text.trim().startsWith("{") ? parse(text) : parseOldText(text);
  const name = file.name.replace(/\.(json|txt)$/i, "").replace(/[^A-Za-z0-9_ \-]+/g, " ").trim().slice(0, 55) + ".json";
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
    const [handle] = await window.showOpenFilePicker({ types: openTypes });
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
  data = db;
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
$("convertBtn").onclick = () =>
  createDatabase(data, "savings_db.json").catch(showError);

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
  try { localStorage.setItem("lastDatabase", name); } catch {}
}

async function startServerMode(names) {
  serverMode = true;
  let last = null;
  try { last = localStorage.getItem("lastDatabase"); } catch {}
  const name = [last, "savings_db.json"].find((n) => names.includes(n));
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
const today = new Date().toLocaleDateString("en-CA");
$("dateFormat").replaceChildren(...Object.keys(DATE_FORMATS).map((key) => new Option(showDate(today, key), key)));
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
  ask("Reset database?", "The goal and every entry in " + name + " will be erased. This cannot be undone.",
    "Reset", true, (d) => {
      d.goal = 0;
      d.entries = [];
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
  if (await save((d) => (d.goal = goal))) event.target.reset();
};

function openEntry(entry) {
  editing = entry ? JSON.stringify(entry) : null;
  $("entryTitle").textContent = entry ? "Edit entry" : "Add entry";
  $("entrySubmit").textContent = entry ? "Save changes" : "Add";
  $("date").value = entry ? entry.date : new Date().toLocaleDateString("en-CA");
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

// ---- "Where": a text box with a dropdown of saved places ----
let activePlace = -1; // highlighted option when using the arrow keys

function closePlaces() {
  $("whereList").hidden = true;
  $("where").setAttribute("aria-expanded", "false");
  activePlace = -1;
}

function pickPlace(place) {
  $("where").value = place;
  closePlaces();
}

// filter is empty when opening, so every saved place shows
function openPlaces(filter = "") {
  const matches = savedPlaces.filter((p) => p.toLowerCase().includes(filter.trim().toLowerCase()));
  if (!matches.length) return closePlaces();
  $("whereList").replaceChildren(...matches.map((place) => {
    const item = document.createElement("li");
    item.setAttribute("role", "option");
    item.textContent = place;
    item.onmousedown = (event) => event.preventDefault(); // keep the cursor in the box
    item.onclick = () => pickPlace(place);
    return item;
  }));
  activePlace = -1;
  $("whereList").hidden = false;
  $("where").setAttribute("aria-expanded", "true");
}

$("where").onclick = () => openPlaces();
$("where").oninput = () => openPlaces($("where").value);
$("where").onblur = closePlaces;
$("whereToggle").onmousedown = (event) => event.preventDefault();
$("whereToggle").onclick = () => {
  if (!$("whereList").hidden) return closePlaces();
  $("where").focus();
  openPlaces();
};
$("where").onkeydown = (event) => {
  const open = !$("whereList").hidden;
  const items = [...$("whereList").children];
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!open) return openPlaces();
    const step = event.key === "ArrowDown" ? 1 : -1;
    activePlace = activePlace < 0 && step < 0 ? items.length - 1 : (activePlace + step + items.length) % items.length;
    items.forEach((item, i) => item.setAttribute("aria-selected", String(i === activePlace)));
    items[activePlace].scrollIntoView({ block: "nearest" });
  } else if (event.key === "Enter" && open && activePlace >= 0) {
    event.preventDefault();
    pickPlace(items[activePlace].textContent);
  } else if (event.key === "Escape" && open) {
    event.preventDefault(); // close the list, not the whole pop-up
    closePlaces();
  } else if (event.key === "Tab") {
    closePlaces();
  }
};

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
    if (!editing) return d.entries.push(entry);
    const i = d.entries.findIndex((x) => JSON.stringify(x) === editing);
    if (i === -1) throw new Error("That entry changed. Reload the page.");
    d.entries[i] = entry;
  };
  if (await save(change)) {
    $("amount").value = "";
    $("where").value = "";
    $("where").value = "";
    closePlaces();
    $("note").value = "";
    $("entryDialog").close();
  } else {
    $("formError").textContent = $("status").textContent; // the page behind is covered
  }
};

// Default the date field to today (local time)
$("date").value = new Date().toLocaleDateString("en-CA");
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

autoLoad();
