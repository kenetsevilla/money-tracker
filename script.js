// Database format (savings_db.json):
//   { "goal": 30000, "entries": [ { "date": "2026-12-01", "type": "IN",
//     "amount": 2500, "where": "Bank", "note": "Payday" } ] }

let data = { goal: 0, entries: [] };
let fileHandle = null; // set only when the browser can write to the file directly
let fromFolder = false; // true when auto-loaded from the folder but not yet connected for saving
let loaded = false;

const $ = (id) => document.getElementById(id);
const canWrite = "showOpenFilePicker" in window;
const jsonTypes = [{ description: "JSON file", accept: { "application/json": [".json"] } }];
const openTypes = [{ description: "Savings database", accept: { "application/json": [".json"], "text/plain": [".txt"] } }];
const peso = (n) => "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
    return { date: e.date, type: e.type, amount: Number(e.amount), where: String(e.where || ""), note: String(e.note || "") };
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
function remember(handle) {
  if (handle) store("readwrite", (files) => files.put(handle, "last")).catch(() => {});
  else store("readwrite", (files) => files.delete("last")).catch(() => {});
}

// Show the main view and tuck the database buttons away
function showLoaded() {
  loaded = true;
  render();
  $("dbPanel").hidden = true;
  $("switchBtn").hidden = false;
  $("switchBtn").setAttribute("aria-expanded", "false");
  $("reconnectBtn").hidden = true;
  $("convertBtn").hidden = true;
}

async function writeFile(text) {
  const stream = await fileHandle.createWritable();
  await stream.write(text);
  await stream.close();
}

function download(text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = "savings_db.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Apply a change, then save it to the text file
async function save(change) {
  try {
    let handle = fileHandle;
    if (!handle && fromFolder && canWrite) {
      [handle] = await window.showOpenFilePicker({ types: jsonTypes });
    }
    // Re-read first so edits made by hand in the file are kept
    const next = handle ? parse(await (await handle.getFile()).text()) : structuredClone(data);
    change(next);
    if (handle) {
      const stream = await handle.createWritable();
      await stream.write(serialize(next));
      await stream.close();
      fileHandle = handle;
      fromFolder = false;
      remember(handle);
      $("status").textContent = "Saved to " + handle.name;
    } else {
      download(serialize(next));
      $("status").textContent = "Downloaded an updated savings_db.json. Replace your old file with it.";
    }
    data = next;
    render();
    return true;
  } catch (err) {
    $("status").textContent = "Not saved. " + err.message;
    return false;
  }
}

function render() {
  const cents = data.entries.reduce(
    (sum, e) => sum + Math.round(e.amount * 100) * (e.type === "IN" ? 1 : -1), 0);
  const balance = cents / 100;

  $("app").hidden = false;
  $("balance").textContent = peso(balance);
  $("progress").value = data.goal ? Math.max(0, Math.min(100, (balance / data.goal) * 100)) : 0;
  $("goalText").textContent = !data.goal ? "No goal set yet."
    : balance >= data.goal ? "Goal of " + peso(data.goal) + " reached!"
    : peso(data.goal - balance) + " left to reach " + peso(data.goal);

  $("rows").replaceChildren();
  // Newest date first
  [...data.entries].sort((a, b) => b.date.localeCompare(a.date)).forEach((e) => {
    const row = $("rows").insertRow();
    row.className = e.type === "IN" ? "in" : "out";
    [e.date, e.type === "IN" ? "Deposit" : "Withdraw", peso(e.amount), e.where, e.note]
      .forEach((value) => (row.insertCell().textContent = value));

    const btn = document.createElement("button");
    btn.textContent = "Delete";
    btn.className = "delete";
    btn.onclick = () => {
      if (!confirm("Delete this entry?")) return;
      const key = JSON.stringify(e);
      save((d) => {
        const i = d.entries.findIndex((x) => JSON.stringify(x) === key);
        if (i !== -1) d.entries.splice(i, 1);
      });
    };
    row.insertCell().appendChild(btn);
  });
}

// handle is null when the browser cannot write to the file directly
function load(text, name, handle) {
  const old = !text.trim().startsWith("{");
  data = old ? parseOldText(text) : parse(text);
  fileHandle = old ? null : handle; // never write JSON into the old .txt
  fromFolder = false;
  if (old) {
    loaded = true;
    $("app").hidden = true;
    $("switchBtn").hidden = true;
    $("dbPanel").hidden = false;
    $("reconnectBtn").hidden = true;
    $("convertBtn").hidden = false;
  } else {
    showLoaded();
    remember(handle);
  }
  $("status").textContent = old
    ? "Old text database found. Click the convert button to save it as savings_db.json."
    : "Opened " + name;
}

function showError(err) {
  if (err.name !== "AbortError") $("status").textContent = err.message; // AbortError = user pressed Cancel
}

$("openBtn").onclick = async () => {
  if (!canWrite) return $("fileInput").click();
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
    load(await file.text(), file.name, null);
  } catch (err) {
    showError(err);
  }
  event.target.value = "";
};

// Write a whole database to a new savings_db.json
async function createDatabase(db, message) {
  try {
    if (canWrite) {
      fileHandle = await window.showSaveFilePicker({ suggestedName: "savings_db.json", types: jsonTypes });
      await writeFile(serialize(db));
    } else {
      fileHandle = null;
      download(serialize(db));
    }
    data = db;
    fromFolder = false;
    showLoaded();
    remember(fileHandle);
    $("status").textContent = message;
  } catch (err) {
    showError(err);
  }
}

$("newBtn").onclick = () => createDatabase({ goal: 0, entries: [] }, "New database ready.");
$("convertBtn").onclick = () => createDatabase(data, "Converted to savings_db.json. Open that file from now on.");

$("switchBtn").onclick = () => {
  const show = $("dbPanel").hidden;
  $("dbPanel").hidden = !show;
  $("switchBtn").setAttribute("aria-expanded", String(show));
};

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
      : "Loaded savings_db.json. Changes will download as a new copy.";
  } catch (err) {
    if (loaded) return;
    // A file that exists but is broken should be reported, not hidden
    $("status").textContent = err instanceof SyntaxError || err.message.startsWith("Entry")
      ? "savings_db.json could not be read. " + err.message
      : "Open or create a database to start.";
  }
}

// Runs when the page opens: last used file first, then the folder
async function autoLoad() {
  let handle = null;
  if (canWrite) handle = await store("readonly", (files) => files.get("last")).catch(() => null);
  if (!handle) return loadFromFolder();

  const open = async () => {
    const file = await handle.getFile();
    load(await file.text(), file.name, handle);
  };
  try {
    if ((await handle.queryPermission({ mode: "readwrite" })) === "granted") return await open();
    // The browser needs one click before it allows access again
    $("reconnectBtn").textContent = "Reconnect " + handle.name;
    $("reconnectBtn").hidden = false;
    $("reconnectBtn").onclick = async () => {
      try {
        if ((await handle.requestPermission({ mode: "readwrite" })) === "granted") await open();
      } catch (err) {
        showError(err);
      }
    };
    $("status").textContent = "Click Reconnect to continue with your last database.";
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

$("addBtn").onclick = () => {
  $("formError").textContent = "";
  $("entryDialog").showModal();
};
$("closeBtn").onclick = () => $("entryDialog").close();

$("entryForm").onsubmit = async (event) => {
  event.preventDefault();
  const entry = {
    date: $("date").value,
    type: $("type").value,
    amount: Number($("amount").value),
    where: $("where").value.trim(),
    note: $("note").value.trim(),
  };
  if (await save((d) => d.entries.push(entry))) {
    $("amount").value = "";
    $("note").value = "";
    $("entryDialog").close();
  } else {
    $("formError").textContent = $("status").textContent; // the page behind is covered
  }
};

// Default the date field to today (local time)
$("date").value = new Date().toLocaleDateString("en-CA");
autoLoad();
