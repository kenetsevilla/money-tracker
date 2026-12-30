# Money Tracker

**A personal finance app that keeps your savings, allowance, budget, bills and debts in one place, and keeps them consistent with each other.**

Money Tracker is built with plain HTML, CSS and JavaScript and a tiny Python server. Your data lives in ordinary JSON files on your own computer. There is no account, no cloud and nothing to install beyond Python.

<!-- Add a screenshot here, for example: ![Money Tracker](docs/screenshot.png) -->

## Contents

- [Features](#features)
- [How the panels connect](#how-the-panels-connect)
- [Getting started](#getting-started)
- [Themes](#themes)
- [Databases and data format](#databases-and-data-format)
- [Privacy and backups](#privacy-and-backups)
- [Project structure](#project-structure)
- [Troubleshooting](#troubleshooting)

---

## Features

### Overview

- Your net position: savings plus allowance, minus bills still to pay and what you owe, plus what you are owed.
- Charts for the last six months of savings balance, deposits against withdrawals, this month's budget by category, and how much of your debts has been paid back.

### Credit

- Add a card with its credit limit and any balance you already owe on it. Each card shows what is outstanding, what is still available and how much of the limit is used.
- **Purchase** records what you bought. A purchase can never go over the available credit.
- **Extras** (cog menu) are set once per card and added to every purchase, such as tax or a fee. Each is a percentage or an amount, and the value can be a number or a formula using `amount`, for example `(amount + 5) * 12%`. A negative value is a discount.
- **Pay** lowers the outstanding balance, and can also take the money out of Savings. **History** lists everything, showing each purchase with its extras (tax, fees) as a separate entry, and lets you remove purchases and payments.
- **Increase limit** raises the limit and is recorded in the card's history. Edit card, Extras and Archive are in the cog at the top right of each card.
- **Edit card** (cog) also sets a **billing date** (the day of the month the statement is made) and a **due date** (how many days after billing it must be paid). The card shows when the next payment is due, and a red ! appears next to it, and in the sidebar, when money is owed and the due date is within a week.
- Credit still owed counts against your net position in Overview.

### Sidebar

- Each panel shows a live number under its name. Bills gets a red dot when something is due within a week or overdue.
- Settings is at the bottom. **Collapse** shrinks the sidebar to icons, and the choice is remembered in `preferences.json`.

### Savings

- Record deposits and withdrawals with a date, place and note.
- See your balance at a glance with the total deposited and withdrawn, and set a savings goal with a progress bar.
- The history shows the newest entries; **View all** opens the full list, a page at a time.
- Search and filter by date range, type, amount range and place.
- **By place** adds up deposits and withdrawals for each place.
- Archive entries to hide them and leave them out of the balance, and browse the archive by the month it was archived.

### Allowance

- Create allowance periods (for example a week or a pay period), each with a start, an end and a note.
- Receive and spend money inside a period and see its totals, and how much you can spend per day for the rest of an active period.
- Periods that have ended are flagged, and any money left can be **transferred** to an active period.
- Record spending that comes from, or goes into, Savings.
- Archive periods you no longer need.

### Monthly budget

- One budget per month. Changing one month never changes another. A new budget can start empty or copy the categories, limits and notes from an earlier month.
- Give each category a monthly limit and an optional note, and see what is spent, remaining and used.
- Optionally **link the allowance** to a month, so it appears as its own row with its spending.
- Review expenses with **View all**, including the same filters as Savings.
- Archive expenses you no longer want counted.

### Bills

- Record bills with an amount, a due date and a note.
- Choose how a bill repeats: daily, weekly, monthly, yearly, once, or **seasonal** (no fixed due date).
- Overdue, due-this-month, paid-this-month and total amounts are shown on cards.
- A red **!** marks a bill that is overdue or due within a week. Hover it to see when it is due.
- Paying a bill records the date, amount and how it was paid, and moves a repeating bill to its next due date. **View all** opens the full payment history with search and filters.
- Optionally take the payment from Savings (ticked by default), which creates the matching withdrawal. Each payment also records what it was "Deducted from" (Savings or anything you type) and the "Payment method" (cash, card, etc.).
- Undo the latest payment, which also reverses the Savings withdrawal.

### Debt

- Track money you owe and money owed to you, with partial and full repayments.
- Outstanding and fully paid debts are listed separately, with the most recently settled first.
- The last few fully paid debts are listed, and **View all** opens the rest with search and filters.
- A progress bar shows how much of each debt is repaid, and a red **!** marks one that is overdue or due within a week.
- Optionally pay or receive through Savings, which creates the matching entry.
- Archive finished debts.

### Settings

- Choose a colour **theme**, an **accent** colour, the **currency** and how dates are shown. Your choices are saved in `preferences.json` next to `server.py`, so every browser sees them.

---

## How the panels connect

Related records stay in step, so you do not have to enter the same money twice.

| Connection | What happens |
|---|---|
| Savings ↔ Allowance | A deposit or withdrawal with the place **Allowance** also appears in the allowance, and the other way round. |
| Allowance → Budget | Linking the allowance to a month shows it as a budget category. It is view-only there; change it in the Allowance panel. |
| Bills → Savings | Paying a bill from savings adds a withdrawal. Undoing the payment archives it again. |
| Debt → Savings | Paying a debt, or being paid back, through savings adds the matching entry. Removing the payment archives it. |

---

## Getting started

### Requirements

- Python 3
- Any modern web browser

### Run it

1. Download or clone the project.

   ```bash
   git clone https://github.com/YOUR-USERNAME/money-tracker.git
   cd money-tracker
   ```

2. Start the server.

   - **Windows:** run `py server.py` (or `python server.py`).
   - **macOS / Linux:** run `sudo python3 server.py`. The app uses port 80, which these systems only allow for administrators. To avoid `sudo`, change `PORT` near the top of `server.py` to something like `8080` and open `http://localhost:8080` instead.

3. Open <http://localhost> in your browser.

Keep the terminal window open while you use the app, and press `Ctrl + C` to stop the server. The server does not open the browser for you.

> [!IMPORTANT]
> The server must be running for changes to be saved to your database files.

### First steps

1. Choose **+ New** next to the database name and give your database a name.
2. Set a savings goal on the Savings balance card, and add your first entry.
3. Add allowance periods, budgets, bills and debts as you need them.

---

## Themes

Each theme is a `.json` file in the `themes` folder, so you can edit one or add your own without touching the code. Any valid file in the folder appears in **Settings → Theme** the next time the page loads.

```json
{
  "name": "Midnight blue",
  "mode": "dark",
  "colors": { "accent": "#2563eb", "panel": "#0f1626", "text": "#e8eefb", "page": "#060912" }
}
```

- `mode` is `dark` or `light`. It decides how a custom accent colour is blended into the theme.
- `colors` use the colour names at the top of `style.css` (without the leading `--`), written as `#rrggbb` or `rgba(...)`. `accent`, `panel` and `text` are required. Copy `themes/purple.json` to start a new theme.
- A file that is invalid is skipped. If the folder is missing, the app uses the built-in Purple colours.

---

## Databases and data format

Each database is one `.json` file in the project folder. You can keep several, for example one per person, and switch between them from the database menu. When the app starts it opens the first database it finds. Files you open or import from elsewhere are copied into the project folder.

Files are checked when they are opened, and a file that does not match the expected format is refused instead of being half loaded. Saving writes a temporary file first, so a crash cannot leave a half-written database.

Amounts are plain numbers and are shown in the currency chosen in Settings (pesos by default). Dates are `YYYY-MM-DD`. A trimmed example:

```json
{
  "goal": 50000,
  "goalNote": "Emergency fund",
  "entries":   [{ "date": "2026-12-01", "type": "IN", "amount": 1500, "where": "Bank", "note": "" }],
  "debts":     [{ "type": "OWE", "person": "Ann", "amount": 100, "date": "2026-11-01", "note": "", "payments": [] }],
  "allowance": [{ "start": "2026-12-01", "end": "2026-12-14", "note": "Work", "transactions": [] }],
  "budgets":   [{ "month": "2026-12", "categories": [{ "name": "Home", "limit": 5000, "note": "" }], "expenses": [] }],
  "bills":     [{ "name": "Electricity", "amount": 1500, "due": "2026-12-31", "repeat": "monthly", "note": "", "payments": [] }]
}
```

---

## Privacy and backups

- Everything stays on your computer. Nothing is sent anywhere.
- The server only listens on your own machine (`127.0.0.1`) and ignores requests meant for any other address.
- Back up your database files regularly. Copying the `.json` files is enough.

> [!WARNING]
> Your database files contain personal financial information. Do not commit them to a public repository. Add this to a `.gitignore` file. The leading `/` matches only the project folder itself, so the files in `themes/` are not ignored:
>
> ```gitignore
> /*.json
> *.tmp
> ```

---

## Project structure

```text
money-tracker/
├── index.html         # Page structure
├── style.css          # Styling
├── script.js          # Application logic
├── server.py          # Local server that saves the databases
├── themes/            # One .json file per colour theme
│   ├── purple.json
│   ├── midnight.json
│   ├── forest.json
│   └── light.json
└── README.md
```

Your databases are created next to `server.py` the first time you save, so they are not part of the repository.

---

## Troubleshooting

| Problem | What to do |
|---|---|
| "Permission denied" when starting | Port 80 needs administrator rights on macOS and Linux. Use `sudo`, or change `PORT` in `server.py`. |
| "Address already in use" | Another program is using port 80. Close it, or change `PORT` in `server.py`. |
| The page opens but changes are not saved | Check that the server window is still running and that you opened the app through `http://localhost`, not by opening `index.html` directly. |
| The Theme setting is missing or empty | The `themes` folder must sit next to `server.py`, and the app must be opened through `http://localhost`. |
| A file is refused when opened | It does not match the expected format. Open a copy that was saved by Money Tracker. |
