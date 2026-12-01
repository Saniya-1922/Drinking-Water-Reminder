# 💧 Daily Water Reminder

A simple, modern, **beginner-friendly** Drinking Water Reminder web app.
Track your daily water intake, set a goal, get **browser notifications**,
and review your history and weekly stats.

- **No frameworks, no build step, no dependencies.**
- Plain **HTML + CSS + JavaScript**.
- Data saved locally in your browser with **Local Storage** (nothing is sent to any server).
- Works on **mobile, tablet, and desktop** (responsive).

---

## 📁 Project structure

```
drinking water reminder/
├── index.html   → Page structure: header, navigation, and the 4 sections
│                  (Home, History, Statistics, Settings).
├── style.css    → All styling: light-blue + white theme, rounded cards,
│                  soft shadows, water-glass animation, responsive layout.
├── app.js       → All logic: state, Local Storage, calculations, rendering,
│                  reminders (Browser Notifications API), event handling.
└── README.md    → This file.
```

### What each file does

| File | Purpose |
|------|---------|
| `index.html` | The skeleton of the app. Contains empty containers (e.g. `<div id="statConsumed">`) that `app.js` fills in. Loads `style.css` in `<head>` and `app.js` at the end of `<body>`. |
| `style.css` | Everything visual. Uses CSS variables (design tokens) at the top so you can change the whole color theme in one place. Mobile-first with media queries. |
| `app.js` | Everything functional, split into small, commented functions. See the header comment in the file for a full map. |

---

## ▶️ How to run it locally

You don't need to install anything.

**Easiest:** open `index.html` in your browser (double-click it).

**Recommended (so Local Storage always works):** serve the folder over HTTP.
Any static server works, for example:

```bash
# If you have Python:
python -m http.server 8000

# …or with Node.js:
npx serve
```

Then open the printed URL (e.g. `http://localhost:8000`).

> **Why a local server?** Some browsers restrict Local Storage and
> notifications on `file://` pages. Serving over `http://localhost`
> avoids that. The app still won't crash on `file://` — it just shows a
> helpful message if saving isn't possible.

---

## ✨ Features

### 🏠 Home (Dashboard)
- Welcome message with a time-of-day greeting.
- Today's date.
- Daily goal (default **2000 ml**, customizable).
- Amount consumed today, remaining amount, and **goal completion %**.
- A **progress bar** and an animated **water glass** that fills up.
- 🎉 Congratulation message when the daily goal is reached.
- **Add water** buttons: **100 / 200 / 250 / 500 ml**, plus a **custom amount** field.
- Success message after adding water; invalid or negative amounts are rejected.

### 💧 Adding water
- All amounts are validated: must be a **positive, finite number**; empties,
  non-numbers, `0`, and negatives are ignored with a friendly toast.
- Totals update automatically.

### 🎯 Daily goal
- Default **2000 ml**; change it in **Settings** (any positive amount).
- Invalid goals are rejected and the saved value is restored.

### 🔔 Water reminders (Browser Notifications API)
- **Enable / disable** reminders.
- Choose interval: **30 minutes / 1 hour / 2 hours**.
- Set a **reminder start time** and **end time** (overnight windows supported;
  equal start/end = always on).
- Uses `Notification.requestPermission()` and `new Notification(...)`.
- Shows current permission status and step-by-step instructions for
  re-enabling notifications in Chrome / Edge / Firefox / Safari.
- Handles unsupported browsers and `denied` permission gracefully.
- Reminders fire **while the app is open** in a tab (no service worker /
  background process — kept simple on purpose).
- A `lastReminderAt` timestamp prevents duplicate/spammy notifications.

### 📋 History
- List of every intake record with **time** and **amount**, newest first.
- **Delete** an incorrect entry (per-entry trash button).
- Persisted in Local Storage; survives page refreshes.

### 📊 Statistics
- Today's total and daily-goal completion.
- Simple **weekly chart** (last 7 days, pure CSS — no charting library);
  bars reaching your goal are highlighted.
- Optional **calorie** totals (see below).

### 🔥 Calories (optional, simple)
- **Fun fact: plain water has 0 calories!** Drinking water doesn't add any.
- A separate, lightweight **daily calorie tracker** runs alongside water
  without touching any water feature — ignore it if you only want hydration.
- **Home:** a Calories card shows today's total, goal, remaining, %,
  a progress bar, an **add custom amount (kcal)** field, and a compact
  list of today's entries with **delete**.
- **Statistics:** calories today + calorie-goal completion.
- **Settings:** customizable **daily calorie goal** (default ~**2000 kcal**);
  invalid/negative values are rejected.
- Numbers are **approximate** (rounded; no false precision).
- Calorie entries are saved in Local Storage; **today resets each day**
  while history is preserved; **Reset all data** clears them too.

### 🔥 Unique extras (what makes this app stand out)
- **Hydration streaks:** current **streak** + **best streak**, shown on Home &
  Statistics. A streak counts consecutive days you hit your goal; today can
  still extend it before the day ends.
- **Personal bests:** **best day** (most ml) + **lifetime total** tracked.
- **Contribution heatmap:** a **4-week calendar** on Statistics; each cell's
  color shows how close you got to your goal that day (goal days outlined;
  today highlighted). Hover a cell for details.
- **Smart goal suggestion:** enter your **body weight (kg)** in Settings; the
  app suggests ~**33 ml/kg** and a one-click **Apply**. *Rough guideline, not
  medical advice; you can always set any goal manually.* Weight is optional + saved.
- **Custom quick-add sizes:** edit the one-tap **+X ml** buttons on Home
  (add/remove sizes; reset to defaults). Saved + applied instantly.
- **Backup & restore:** **Export** your entire data to a `.json` file and
  **Restore** it later (validated + sanitized; restoring asks for confirmation).
  No cloud — files stay on your device. Under **Settings → Backup & restore**.

### 🌅 Daily reset (new day)
- On a **new local day**, today's total starts at **0** automatically…
- …while **all previous days are preserved** in history and the weekly chart.
- A minute-by-minute clock check catches midnight while the app is open.

### 💾 Data persistence
Everything is stored in `window.localStorage` under the key
**`waterReminderApp.v1`**:
- goal, all entries, reminder settings, `lastActiveDate`, `congratulatedDate`,
  `calorieGoal`, `calorieEntries`, `quickAddMl`, `weightKg`.
- **Restores saved data on refresh.**
- Reads are **sanitized**: corrupted/old data can't crash the app.
- Saving is wrapped in `try/catch`; if Local Storage is full or disabled you
  get a helpful message instead of an error.
- **Settings → Reset all data** clears everything (with confirmation).

### 🧭 Navigation
Four sections — **Home · History · Statistics · Settings** —
with a bottom nav bar that works on mobile and desktop.

---

## ✅ Feature checklist (all working)

- [x] Welcome message + today's date
- [x] Goal / consumed / remaining / percentage
- [x] Progress bar + animated water glass
- [x] Add water: 100 / 200 / 250 / 500 ml + custom amount
- [x] Success message; rejects invalid & negative amounts
- [x] Customizable daily goal (default 2000 ml)
- [x] Goal reached congratulation
- [x] Reminders on/off; 30 min / 1 h / 2 h; start & end times
- [x] Browser notifications with proper permission handling + instructions
- [x] History list with time + amount; delete an entry
- [x] Today's total; daily completion; weekly 7-day chart
- [x] Optional daily calorie tracker (water = 0 kcal); customizable kcal goal; add/delete; resets daily, keeps history
- [x] Unique: hydration streaks + personal bests; 4-week contribution heatmap; smart weight-based goal; custom quick-add sizes; JSON backup & restore
- [x] Local Storage save + restore on refresh
- [x] Reset daily total on a new day; keep history
- [x] Responsive mobile / tablet / desktop
- [x] No console errors; safe fallbacks when a feature is unavailable

---

## 🔍 Notification permissions (quick guide)

1. Press **Enable browser notifications** in **Settings**.
2. Accept the browser prompt.
3. If you previously **blocked** notifications, the app can't re-ask;
   re-allow it in browser settings (see **“How to enable browser
   notification permissions”** inside Settings).
4. Keep this page open in a tab for reminders to fire.

---

## 🛠️ Tech notes for beginners

- **`DOMContentLoaded`** → `init()` runs once everything is loaded.
- **Event delegation** on lists (history, quick-add) so dynamically added
  buttons just work.
- **`textContent` / `createElement`** are used to render user data (no
  `innerHTML` injection).
- **Local date** (`getFullYear/getMonth/getDate`), not UTC, decides "today",
  so days flip at *your* midnight.
- **`prefers-reduced-motion`** is respected.
- No console errors by design; storage / notification calls are guarded.

Happy hydrating! 💙
