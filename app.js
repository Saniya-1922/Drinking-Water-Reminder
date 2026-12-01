/* =====================================================================
   app.js — All logic for the Daily Water Reminder app.
   ---------------------------------------------------------------------
   Plain JavaScript (no frameworks). Structure of this file:

     1. Constants ............ fixed numbers + defaults
     2. State ................ the in-memory copy of everything
     3. Local Storage ........ load/save + cleaning up saved data
     4. Date helpers ......... formatting + "what day is it?"
     5. Derived data ......... today's total, percentage, weekly totals
     6. Rendering ............ draw Home / History / Statistics / Settings
     7. Actions .............. add water, delete entry, set goal…
     8. Toasts ............... small temporary messages
     9. Browser notifications  permission + sending + scheduling
    10. Navigation ........... switch between the 4 sections
    11. Event listeners ...... wire up buttons + inputs
    12. Init ................. runs once when the page loads

   Data model (saved in Local Storage under STORAGE_KEY):

     {
       goalMl: number,                       // daily goal in milliliters
       entries: [                            // every water intake record
         { id: string, amountMl: number, timestamp: string (ISO) }
       ],
       reminders: {
         enabled: boolean,                   // user wants reminders
         intervalMinutes: 30 | 60 | 120,     // how often
         startTime: "HH:MM",                 // reminder window start
         endTime: "HH:MM",                   // reminder window end
         lastReminderAt: string | null       // ISO time of last notification
       },
       lastActiveDate: "YYYY-MM-DD" | null,  // used to detect a new day
       congratulatedDate: "YYYY-MM-DD" | null,// avoid repeating the toast

       // optional daily calorie tracker (independent of water; water = 0 kcal)
       calorieGoal: number,                  // daily kcal goal (default 2000)
       calorieEntries: [                     // food/drink calorie records
         { id: string, calories: number, timestamp: string (ISO) }
       ],

       // unique extras
       quickAddMl: number[],                 // editable quick-add sizes (ml)
       weightKg: number | null               // optional; smart-goal suggestion
     }

   NOTE about "reset daily intake when a new day begins":
   Today's total is *calculated* by filtering entries whose local date
   matches today. So on a new day the total automatically starts at 0,
   while previous days stay in `entries` (history + weekly chart keep
   working). We also watch the clock and re-render when the day changes.
   ===================================================================== */

'use strict';

/* ----------------------------- 1. Constants ---------------------------- */

const STORAGE_KEY = 'waterReminderApp.v1'; // Local Storage key
const DEFAULT_GOAL_ML = 2000;              // requirement: default 2000 ml
const DEFAULT_CALORIE_GOAL = 2000;         // optional calorie tracker default (kcal)
const QUICK_ADD_AMOUNTS_ML = [100, 200, 250, 500]; // quick-add buttons
const REMINDER_INTERVALS_MIN = [30, 60, 120];      // 30 min / 1 h / 2 h
const REMINDER_CHECK_MS = 30 * 1000;   // check reminders every 30 seconds
const CLOCK_CHECK_MS = 60 * 1000;      // check for a new day every minute
const DEFAULT_REMINDER_START = '08:00';
const DEFAULT_REMINDER_END = '22:00';

/* ------------------------------- 2. State ------------------------------ */

// Fresh copy of the default state (never mutate DEFAULT_STATE itself).
function createDefaultState() {
  return {
    goalMl: DEFAULT_GOAL_ML,
    entries: [],
    reminders: {
      enabled: false,
      intervalMinutes: 60,
      startTime: DEFAULT_REMINDER_START,
      endTime: DEFAULT_REMINDER_END,
      lastReminderAt: null,
    },
    lastActiveDate: null,
    congratulatedDate: null,

    // ---- Optional daily calorie tracker (independent of water) ----
    calorieGoal: DEFAULT_CALORIE_GOAL,   // daily kcal goal
    calorieEntries: [],                  // { id, calories, timestamp }

    // ---- Convenience + personalization ----
    quickAddMl: [...QUICK_ADD_AMOUNTS_ML], // editable quick-add sizes (ml)
    weightKg: null,                        // optional; for smart goal suggestion
  };
}

let state = loadState();            // the single source of truth
let reminderTimer = null;           // setInterval handle for reminders
let clockTimer = null;              // setInterval handle for the clock
let toastTimer = null;              // setTimeout handle for toasts

// Are browser notifications supported in this browser?
const NOTIFICATIONS_SUPPORTED = ('Notification' in window);

/* --------------------------- 3. Local Storage -------------------------- */

/**
 * Load saved data. Never throws: if Local Storage is unavailable
 * (private mode, disabled, corrupted JSON…) we start with defaults
 * and show a helpful message. Broken entries are filtered out.
 */
function loadState() {
  const fresh = createDefaultState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    return sanitizeState(JSON.parse(raw));
  } catch (err) {
    console.warn('[WaterReminder] Could not read saved data; starting fresh.', err);
    return fresh;
  }
}

/** Save current state. Never throws; warns the user if saving fails. */
function saveState() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('[WaterReminder] Could not save data.', err);
    showToast('⚠️ Could not save data in this browser. It will not persist after closing.', 'warn');
  }
}

/**
 * Clean up data read from Local Storage so a corrupted/old value
 * can never crash the app. Missing fields fall back to defaults.
 */
function sanitizeState(raw) {
  const clean = createDefaultState();
  if (!raw || typeof raw !== 'object') return clean;

  // Daily goal: positive finite number.
  if (Number.isFinite(Number(raw.goalMl)) && Number(raw.goalMl) > 0) {
    clean.goalMl = Math.round(Number(raw.goalMl));
  }

  // Entries: keep only valid records.
  if (Array.isArray(raw.entries)) {
    clean.entries = raw.entries
      .filter((e) =>
        e && typeof e === 'object' &&
        Number.isFinite(Number(e.amountMl)) && Number(e.amountMl) > 0 &&
        typeof e.timestamp === 'string' && !Number.isNaN(Date.parse(e.timestamp))
      )
      .map((e) => ({
        id: typeof e.id === 'string' && e.id ? e.id : generateId(),
        amountMl: Number(e.amountMl),
        timestamp: new Date(e.timestamp).toISOString(),
      }));
  }

  // Reminders.
  const r = raw.reminders;
  if (r && typeof r === 'object') {
    clean.reminders.enabled = r.enabled === true;
    if (REMINDER_INTERVALS_MIN.includes(Number(r.intervalMinutes))) {
      clean.reminders.intervalMinutes = Number(r.intervalMinutes);
    }
    if (isValidTimeString(r.startTime)) clean.reminders.startTime = r.startTime;
    if (isValidTimeString(r.endTime)) clean.reminders.endTime = r.endTime;
    if (typeof r.lastReminderAt === 'string' && !Number.isNaN(Date.parse(r.lastReminderAt))) {
      clean.reminders.lastReminderAt = r.lastReminderAt;
    }
  }

  if (typeof raw.lastActiveDate === 'string') clean.lastActiveDate = raw.lastActiveDate;
  if (typeof raw.congratulatedDate === 'string') clean.congratulatedDate = raw.congratulatedDate;

  // Calorie tracker.
  if (Number.isFinite(Number(raw.calorieGoal)) && Number(raw.calorieGoal) > 0) {
    clean.calorieGoal = Math.max(1, Math.round(Number(raw.calorieGoal)));
  }
  if (Array.isArray(raw.calorieEntries)) {
    clean.calorieEntries = raw.calorieEntries
      .filter((e) =>
        e && typeof e === 'object' &&
        Number.isFinite(Number(e.calories)) && Number(e.calories) > 0 &&
        typeof e.timestamp === 'string' && !Number.isNaN(Date.parse(e.timestamp))
      )
      .map((e) => ({
        id: typeof e.id === 'string' && e.id ? e.id : generateId(),
        calories: Number(e.calories),
        timestamp: new Date(e.timestamp).toISOString(),
      }));
  }

  // Editable quick-add sizes: positive integers, de-duped; empty → default.
  if (Array.isArray(raw.quickAddMl)) {
    const sizes = raw.quickAddMl
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
      .map((n) => Math.round(n))
      .filter((n, i, arr) => arr.indexOf(n) === i)
      .sort((a, b) => a - b);
    clean.quickAddMl = sizes.length ? sizes : [...QUICK_ADD_AMOUNTS_ML];
  }

  // Optional body weight (kg) for the smart-goal suggestion.
  if (Number.isFinite(Number(raw.weightKg)) && Number(raw.weightKg) > 0) {
    clean.weightKg = Number(raw.weightKg);
  }

  return clean;
}

/** Generate a simple unique id for each entry. */
function generateId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
}

/* ---------------------------- 4. Date helpers --------------------------- */

function pad2(n) { return String(n).padStart(2, '0'); }

/** Local calendar date as "YYYY-MM-DD" (NOT UTC — we want the user's day). */
function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** "YYYY-MM-DD" + offset days → "YYYY-MM-DD". */
function shiftDayKey(key, offsetDays) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + offsetDays);
  return dayKey(dt);
}

/** Long, friendly date, e.g. "Monday, November 30, 2026". */
function formatDateLong(date = new Date()) {
  return date.toLocaleDateString(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

/** Short weekday for chart labels, e.g. "Mon". */
function formatDayShort(date) {
  return date.toLocaleDateString(undefined, { weekday: 'short' });
}

/** Time of day, e.g. "14:05". */
function formatTime(date) {
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Full date + time for history entries. */
function formatDateTime(isoString) {
  const d = new Date(isoString);
  return `${formatDateLong(d)} · ${formatTime(d)}`;
}

/** "HH:MM" → minutes since midnight, or null if invalid. */
function timeToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function isValidTimeString(value) { return timeToMinutes(value) !== null; }

/* --------------------------- 5. Derived data ---------------------------- */

function entryDayKey(entry) { return dayKey(new Date(entry.timestamp)); }

/** All entries recorded on the local day `key`. */
function entriesForDay(key) { return state.entries.filter((e) => entryDayKey(e) === key); }

/** Total ml consumed today. */
function todayTotal() {
  return entriesForDay(dayKey()).reduce((sum, e) => sum + e.amountMl, 0);
}

/** Total ml consumed on a given day key. */
function totalForDay(key) {
  return entriesForDay(key).reduce((sum, e) => sum + e.amountMl, 0);
}

/** Goal completion percentage (0+; can exceed 100 if you over-drink). */
function completionPercent(total, goal) {
  if (!Number.isFinite(total) || !Number.isFinite(goal) || goal <= 0) return 0;
  return Math.round((total / goal) * 100);
}

/** Array of the last 7 days (oldest → today): { key, date, total }. */
function weeklyTotals() {
  const today = dayKey();
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const key = shiftDayKey(today, -i);
    const [y, m, d] = key.split('-').map(Number);
    days.push({ key, date: new Date(y, m - 1, d), total: totalForDay(key) });
  }
  return days;
}

/** Format ml nicely. */
function formatMl(amount) { return `${Math.round(amount)} ml`; }

/* ---- Unique extras: streaks, personal bests, heatmap ---- */

/** Map of day-key → total ml (water only). */
function totalsByDay() {
  const totals = {};
  for (const e of state.entries) {
    const key = entryDayKey(e);
    totals[key] = (totals[key] || 0) + e.amountMl;
  }
  return totals;
}

/** Set of day-keys where the daily water goal was met. */
function goalMetDays() {
  const totals = totalsByDay();
  return new Set(Object.keys(totals).filter((k) => totals[k] >= state.goalMl));
}

/**
 * Current streak: consecutive days (ending today, or yesterday if
 * today isn't met yet) where the goal was reached.
 */
function currentStreak() {
  const met = goalMetDays();
  let streak = 0;
  let key = dayKey();
  if (!met.has(key)) key = shiftDayKey(key, -1); // today can still extend the streak
  while (met.has(key)) { streak++; key = shiftDayKey(key, -1); }
  return streak;
}

/** Longest streak ever recorded. */
function longestStreak() {
  const sorted = [...goalMetDays()].sort();
  let best = 0, cur = 0, prev = null;
  for (const key of sorted) {
    if (prev && shiftDayKey(prev, 1) === key) cur++;
    else cur = 1;
    best = Math.max(best, cur);
    prev = key;
  }
  return best;
}

/** Best single day: { key, total } (0 if no data). */
function bestDay() {
  const totals = totalsByDay();
  let best = { key: null, total: 0 };
  for (const [key, total] of Object.entries(totals)) {
    if (total > best.total) best = { key, total };
  }
  return best;
}

/** Lifetime total ml of water tracked. */
function lifetimeTotal() {
  return state.entries.reduce((sum, e) => sum + e.amountMl, 0);
}

/** Heatmap cells for the last `weeks` weeks (incl. today). */
function heatmapDays(weeks = 4) {
  const totals = totalsByDay();
  const today = dayKey();
  const count = weeks * 7;
  const cells = [];
  for (let i = count - 1; i >= 0; i--) {
    const key = shiftDayKey(today, -i);
    const total = totals[key] || 0;
    const pct = state.goalMl > 0 ? total / state.goalMl : 0;
    // intensity level 0..4
    let level = 0;
    if (total > 0) {
      if (pct >= 1) level = 4;
      else if (pct >= 0.66) level = 3;
      else if (pct >= 0.33) level = 2;
      else level = 1;
    }
    cells.push({ key, total, level, isToday: key === today, met: total >= state.goalMl });
  }
  return cells;
}

/** Format calories nicely (approximate; rounded kcal). */
function formatKcal(amount) { return `${Math.round(amount)} kcal`; }

/* ---- Optional calorie tracker (independent of water) ---- */

function calorieEntryDayKey(entry) { return dayKey(new Date(entry.timestamp)); }

/** Total kcal on a given local day key. */
function calorieTotalForDay(key) {
  return state.calorieEntries
    .filter((e) => calorieEntryDayKey(e) === key)
    .reduce((sum, e) => sum + e.calories, 0);
}

/** Total kcal today. */
function todayCalories() { return calorieTotalForDay(dayKey()); }

/* ----------------------------- 6. Rendering ----------------------------- */

/** Re-render every section. */
function render() {
  renderHome();
  renderHistory();
  renderCalories();
  renderStreaks();
  renderStatistics();
  renderSettings();
  updateDateHeader();
}

/** Unique extras on Home + Statistics: streaks & personal bests. */
function renderStreaks() {
  const streak = currentStreak();
  const best = bestDay();

  // Home badge
  setText('homeStreak', streak > 0 ? `🔥 ${streak}-day streak` : 'Start your streak today!');
  const badge = document.getElementById('homeStreak');
  if (badge) badge.classList.toggle('streak-active', streak > 0);

  // Statistics
  setText('statStreak', `${streak} ${streak === 1 ? 'day' : 'days'}`);
  setText('statBestStreak', `${longestStreak()} ${longestStreak() === 1 ? 'day' : 'days'}`);
  setText('statBestDay', best.total > 0 ? `${formatMl(best.total)}${best.key ? ' · ' + best.key : ''}` : '—');
  setText('statLifetime', formatMl(lifetimeTotal()));
}

function renderHome() {
  const total = todayTotal();
  const goal = state.goalMl;
  const percent = completionPercent(total, goal);
  const barPercent = Math.max(0, Math.min(100, percent)); // bar caps at 100%
  const remaining = Math.max(0, goal - total);

  // Greeting based on time of day.
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning! ☀️' :
    hour < 18 ? 'Good afternoon! 🌤️' : 'Good evening! 🌙';
  setText('home-title', `${greeting}`);

  setText('homeDate', `Today is ${formatDateLong()}`);

  // Water glass + progress bar.
  setStyleHeight('waterFill', `${barPercent}%`);
  setText('progressPercent', String(percent));
  setStyleWidth('progressBarFill', `${barPercent}%`);
  const bar = document.getElementById('progressBar');
  if (bar) bar.setAttribute('aria-valuenow', String(barPercent));

  // Numbers.
  setText('statGoal', formatMl(goal));
  setText('statConsumed', formatMl(total));
  setText('statRemaining', formatMl(remaining));

  // Congratulations banner.
  const congrats = document.getElementById('congratsCard');
  if (congrats) congrats.hidden = total < goal;
}

function renderHistory() {
  const list = document.getElementById('historyList');
  const empty = document.getElementById('historyEmpty');
  if (!list) return;

  // Newest first.
  const sorted = [...state.entries].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  list.textContent = ''; // clear

  for (const entry of sorted) {
    const li = document.createElement('li');
    li.className = 'history-item';

    const info = document.createElement('div');
    info.className = 'history-info';

    const amount = document.createElement('span');
    amount.className = 'history-amount';
    amount.textContent = `💧 ${formatMl(entry.amountMl)}`;

    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = formatDateTime(entry.timestamp);

    info.appendChild(amount);
    info.appendChild(time);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'delete-btn';
    del.dataset.action = 'delete';
    del.dataset.id = entry.id;
    del.setAttribute('aria-label', `Delete ${formatMl(entry.amountMl)} entry`);
    del.textContent = '🗑️';

    li.appendChild(info);
    li.appendChild(del);
    list.appendChild(li);
  }

  if (empty) empty.hidden = sorted.length > 0;
}

/** Optional daily calorie tracker. */
function renderCalories() {
  const total = todayCalories();
  const goal = state.calorieGoal;
  const percent = completionPercent(total, goal);        // reuses same math; can exceed 100
  const barPercent = Math.max(0, Math.min(100, percent)); // bar caps at 100%
  const remaining = Math.max(0, goal - total);

  setText('calToday', formatKcal(total));
  setText('calGoal', formatKcal(goal));
  setText('calRemaining', formatKcal(remaining));
  setText('calPercent', String(percent));
  setStyleWidth('calProgressFill', `${barPercent}%`);
  const bar = document.getElementById('calProgressBar');
  if (bar) bar.setAttribute('aria-valuenow', String(barPercent));

  // Compact list of today's calorie entries (newest first), with delete.
  const list = document.getElementById('calorieList');
  if (list) {
    const key = dayKey();
    const todays = state.calorieEntries
      .filter((e) => calorieEntryDayKey(e) === key)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    list.textContent = '';
    for (const entry of todays) {
      const li = document.createElement('li');
      li.className = 'history-item';

      const info = document.createElement('div');
      info.className = 'history-info';

      const amount = document.createElement('span');
      amount.className = 'history-amount';
      amount.textContent = `🔥 ${formatKcal(entry.calories)}`;

      const time = document.createElement('span');
      time.className = 'history-time';
      time.textContent = `approx. · ${formatTime(new Date(entry.timestamp))}`;

      info.appendChild(amount);
      info.appendChild(time);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'delete-btn';
      del.dataset.action = 'delete-calorie';
      del.dataset.id = entry.id;
      del.setAttribute('aria-label', `Delete ${formatKcal(entry.calories)} entry`);
      del.textContent = '🗑️';

      li.appendChild(info);
      li.appendChild(del);
      list.appendChild(li);
    }

    const empty = document.getElementById('calorieEmpty');
    if (empty) empty.hidden = todays.length > 0;
  }
}

function renderStatistics() {
  const total = todayTotal();
  const percent = completionPercent(total, state.goalMl);

  setText('statTodayTotal', formatMl(total));
  setText('statCompletion', `${percent}%`);

  // Optional calories.
  const calTotal = todayCalories();
  setText('statCalToday', formatKcal(calTotal));
  setText('statCalCompletion', `${completionPercent(calTotal, state.calorieGoal)}%`);

  // Unique: contribution heatmap (last 4 weeks).
  renderHeatmap();

  const chart = document.getElementById('weeklyChart');
  if (!chart) return;

  const days = weeklyTotals();
  const maxValue = Math.max(state.goalMl, ...days.map((d) => d.total), 1);

  chart.textContent = '';

  for (const day of days) {
    const col = document.createElement('div');
    col.className = 'chart-col' + (day.total >= state.goalMl && day.total > 0 ? ' goal-reached' : '');

    const value = document.createElement('span');
    value.className = 'chart-value';
    value.textContent = day.total > 0 ? String(Math.round(day.total)) : '0';

    const track = document.createElement('div');
    track.className = 'chart-track';

    const bar = document.createElement('div');
    bar.className = 'chart-bar';
    const heightPercent = Math.round((day.total / maxValue) * 100);
    // set height on next frame so the CSS transition plays
    requestAnimationFrame(() => { bar.style.height = `${heightPercent}%`; });

    track.appendChild(bar);

    const label = document.createElement('span');
    label.className = 'chart-day';
    label.textContent = day.key === dayKey() ? 'Today' : formatDayShort(day.date);

    col.appendChild(value);
    col.appendChild(track);
    col.appendChild(label);
    chart.appendChild(col);
  }
}

/** Contribution heatmap: last 4 weeks, color = % of goal. */
function renderHeatmap() {
  const container = document.getElementById('heatmap');
  if (!container) return;

  const cells = heatmapDays(4);
  container.textContent = '';

  for (const cell of cells) {
    const box = document.createElement('div');
    box.className = 'heat-cell level-' + cell.level +
      (cell.isToday ? ' is-today' : '') + (cell.met ? ' met' : '');
    box.dataset.level = String(cell.level);
    const pct = state.goalMl > 0 ? Math.round((cell.total / state.goalMl) * 100) : 0;
    box.title = `${cell.key}: ${formatMl(cell.total)} (${pct}% of goal)`;
    box.setAttribute('aria-label', box.title);
    container.appendChild(box);
  }
}

function renderSettings() {
  setInputValue('goalInput', String(state.goalMl));
  setInputValue('calorieGoalInput', String(state.calorieGoal));
  setInputValue('reminderStart', state.reminders.startTime);
  setInputValue('reminderEnd', state.reminders.endTime);
  setInputValue('reminderInterval', String(state.reminders.intervalMinutes));

  // Smart goal: body weight (kg), don't clobber while typing if re-rendering.
  const weightInput = document.getElementById('weightKgInput');
  if (weightInput && document.activeElement !== weightInput) {
    weightInput.value = state.weightKg ? String(state.weightKg) : '';
  }

  const toggle = document.getElementById('reminderToggle');
  if (toggle) toggle.checked = state.reminders.enabled;

  renderQuickAddSettings();
  updateNotificationStatus();
}

/** Render the editable quick-add-size list in Settings. */
function renderQuickAddSettings() {
  const list = document.getElementById('quickAddSettingsList');
  if (!list) return;

  const sizes = state.quickAddMl || [];
  list.textContent = '';

  if (sizes.length === 0) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'No custom sizes — defaults will be used.';
    list.appendChild(p);
  }

  sizes.forEach((amount, index) => {
    const chip = document.createElement('span');
    chip.className = 'size-chip';
    chip.textContent = `+${amount} ml`;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'chip-remove';
    remove.dataset.index = String(index);
    remove.setAttribute('aria-label', `Remove +${amount} ml size`);
    remove.textContent = '×';

    chip.appendChild(remove);
    list.appendChild(chip);
  });

  // Update smart-goal suggestion text if present.
  updateSmartGoalSuggestion();
}

/** Compute + show a suggested goal from body weight (~33 ml/kg). */
function updateSmartGoalSuggestion() {
  const out = document.getElementById('smartGoalSuggestion');
  if (!out) return;
  const input = document.getElementById('weightKgInput');
  const kg = Number(input ? input.value : NaN);
  if (!Number.isFinite(kg) || kg <= 0) { out.textContent = ''; return; }
  const suggested = suggestedGoalFromWeight(kg);
  out.textContent = `Suggested daily goal: ~${formatMl(suggested)} (based on ~33 ml per kg body weight). Not medical advice.`;
  const applyBtn = document.getElementById('applySmartGoalBtn');
  if (applyBtn) applyBtn.dataset.suggested = String(suggested);
}

/** ~33 ml per kg body weight, rounded to nearest 50 ml, min 500. */
function suggestedGoalFromWeight(kg) {
  return Math.max(500, Math.round((kg * 33) / 50) * 50);
}

function updateDateHeader() {
  setText('todayDate', formatDateLong());
}

/* ------------------------------ 7. Actions ------------------------------ */

/**
 * Add water intake.
 * @param {number|string} amountMl amount in milliliters
 * @returns {boolean} true if added
 * Validation: must be a finite number > 0. Invalid/negative amounts
 * are rejected with a helpful message (nothing is stored).
 */
function addWater(amountMl) {
  const amount = Number(amountMl);

  if (amountMl === '' || amountMl === null || !Number.isFinite(amount) || amount <= 0) {
    showToast('⚠️ Please enter a valid positive amount in ml.', 'warn');
    return false;
  }

  // Round to a sensible precision; reject amounts that round to 0.
  const rounded = Math.round(amount * 100) / 100;
  if (rounded <= 0) {
    showToast('⚠️ Amount is too small. Please enter a positive number of ml.', 'warn');
    return false;
  }

  const key = dayKey();
  const before = totalForDay(key);

  state.entries.push({
    id: generateId(),
    amountMl: rounded,
    timestamp: new Date().toISOString(),
  });

  // Congratulate once per day when crossing the goal.
  const after = totalForDay(key);
  const justReachedGoal = before < state.goalMl && after >= state.goalMl;

  saveState();
  render();
  showToast(`💧 Added ${formatMl(rounded)}!`, 'success');

  if (justReachedGoal && state.congratulatedDate !== key) {
    state.congratulatedDate = key;
    saveState();
    showToast('🎉 Daily goal reached! Amazing work!', 'success');
  }

  return true;
}

/** Delete an incorrect entry by id. */
function removeEntry(id) {
  const exists = state.entries.some((e) => e.id === id);
  if (!exists) return;

  state.entries = state.entries.filter((e) => e.id !== id);
  saveState();
  render();
  showToast('🗑️ Entry deleted.');
}

/** Customize the daily goal. Must be a positive number. */
function setGoal(amountMl) {
  const goal = Number(amountMl);

  if (amountMl === '' || amountMl === null || !Number.isFinite(goal) || goal <= 0) {
    showToast('⚠️ Please enter a valid positive daily goal in ml.', 'warn');
    renderSettings(); // restore the input to the saved value
    return false;
  }

  state.goalMl = Math.max(1, Math.round(goal));
  saveState();
  render();
  showToast(`🎯 Daily goal set to ${formatMl(state.goalMl)}.`, 'success');
  return true;
}

/* ---- Optional calorie tracker actions ---- */

/**
 * Add calorie intake.
 * @param {number|string} calories kcal
 * @returns {boolean} true if added
 * Validation mirrors addWater: must be a finite number > 0.
 * (Plain water itself has 0 calories — this tracks food/drinks separately.)
 */
function addCalories(calories) {
  const amount = Number(calories);

  if (calories === '' || calories === null || !Number.isFinite(amount) || amount <= 0) {
    showToast('⚠️ Please enter a valid positive number of calories (kcal).', 'warn');
    return false;
  }

  const rounded = Math.round(amount); // approximate kcal
  if (rounded < 1) {
    showToast('⚠️ Calories are too small. Please enter a positive number.', 'warn');
    return false;
  }

  state.calorieEntries.push({
    id: generateId(),
    calories: rounded,
    timestamp: new Date().toISOString(),
  });

  saveState();
  render();
  showToast(`🔥 Added ${formatKcal(rounded)}.`, 'success');
  return true;
}

/** Delete an incorrect calorie entry by id. */
function removeCalorieEntry(id) {
  const exists = state.calorieEntries.some((e) => e.id === id);
  if (!exists) return;

  state.calorieEntries = state.calorieEntries.filter((e) => e.id !== id);
  saveState();
  render();
  showToast('🗑️ Calorie entry deleted.');
}

/** Customize the daily calorie goal. Must be a positive number. */
function setCalorieGoal(calories) {
  const goal = Number(calories);

  if (calories === '' || calories === null || !Number.isFinite(goal) || goal <= 0) {
    showToast('⚠️ Please enter a valid positive daily calorie goal (kcal).', 'warn');
    renderSettings(); // restore the input to the saved value
    return false;
  }

  state.calorieGoal = Math.max(1, Math.round(goal));
  saveState();
  render();
  showToast(`🎯 Daily calorie goal set to ${formatKcal(state.calorieGoal)}.`, 'success');
  return true;
}

/* ---- Custom quick-add sizes ---- */

/** Add a custom quick-add size (ml). */
function addQuickAddSize(amountMl) {
  const amount = Number(amountMl);
  if (amountMl === '' || amountMl === null || !Number.isFinite(amount) || amount <= 0) {
    showToast('⚠️ Please enter a valid positive size in ml.', 'warn');
    return false;
  }
  const rounded = Math.round(amount);
  const sizes = state.quickAddMl ? [...state.quickAddMl] : [...QUICK_ADD_AMOUNTS_ML];
  if (sizes.includes(rounded)) { showToast('That size already exists.'); return false; }
  sizes.push(rounded);
  sizes.sort((a, b) => a - b);
  state.quickAddMl = sizes;
  saveState();
  buildQuickAddButtons();
  renderQuickAddSettings();
  showToast(`✏️ Added +${rounded} ml size.`, 'success');
  return true;
}

/** Remove a quick-add size by index. */
function removeQuickAddSize(index) {
  const sizes = state.quickAddMl ? [...state.quickAddMl] : [];
  if (index < 0 || index >= sizes.length) return;
  sizes.splice(index, 1);
  state.quickAddMl = sizes.length ? sizes : [...QUICK_ADD_AMOUNTS_ML];
  saveState();
  buildQuickAddButtons();
  renderQuickAddSettings();
}

/** Reset quick-add sizes to defaults. */
function resetQuickAddSizes() {
  state.quickAddMl = [...QUICK_ADD_AMOUNTS_ML];
  saveState();
  buildQuickAddButtons();
  renderQuickAddSettings();
  showToast('✏️ Quick-add sizes reset.');
}

/* ---- Smart goal (body weight) ---- */

/** Save body weight (kg). Does NOT auto-change the goal. */
function setWeight(kg) {
  const value = Number(kg);
  if (kg === '' || kg === null) { state.weightKg = null; saveState(); updateSmartGoalSuggestion(); return true; }
  if (!Number.isFinite(value) || value <= 0) { showToast('⚠️ Please enter a valid positive weight in kg.', 'warn'); return false; }
  state.weightKg = Math.round(value * 10) / 10;
  saveState();
  updateSmartGoalSuggestion();
  return true;
}

/** Apply the suggested goal from body weight. */
function applySmartGoal() {
  const input = document.getElementById('weightKgInput');
  const kg = Number(input ? input.value : NaN);
  if (!Number.isFinite(kg) || kg <= 0) { showToast('⚠️ Enter your weight first.', 'warn'); return; }
  setWeight(kg);
  setGoal(suggestedGoalFromWeight(kg));
}

/* ---- Backup & restore (JSON) ---- */

/** Download the entire app state as a JSON backup file. */
function exportData() {
  try {
    const json = JSON.stringify(state, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `water-reminder-backup-${dayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('💾 Backup downloaded.', 'success');
  } catch (err) {
    console.warn('[WaterReminder] Export failed.', err);
    showToast('⚠️ Could not export data in this browser.', 'warn');
  }
}

/** Restore state from a previously exported JSON backup file. */
function importData(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const ok = window.confirm('Restore backup? This will REPLACE your current data.');
      if (!ok) return;
      state = sanitizeState(parsed);   // validate + clean; never crashes
      saveState();
      buildQuickAddButtons();
      render();
      showToast('✅ Backup restored.', 'success');
    } catch (err) {
      console.warn('[WaterReminder] Import failed.', err);
      showToast('⚠️ That file is not a valid backup.', 'warn');
    }
  };
  reader.onerror = () => showToast('⚠️ Could not read that file.', 'warn');
  reader.readAsText(file);
}

/** Reset everything (with a confirmation). */
function resetAllData() {
  const ok = window.confirm('Reset ALL data? This erases your history, goal, and reminder settings. This cannot be undone.');
  if (!ok) return;

  try { window.localStorage.removeItem(STORAGE_KEY); } catch (err) { /* ignore */ }
  state = createDefaultState();
  saveState();
  render();
  showToast('🔄 All data reset.', 'success');
}

/* -------------------------------- 8. Toasts ----------------------------- */

/** Show a temporary message. type: "info" | "success" | "warn". */
function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  if (!toast) return;

  toast.textContent = message;
  toast.dataset.type = type;
  toast.hidden = false;

  // restart the CSS animation
  toast.classList.remove('show');
  void toast.offsetWidth; // force reflow
  toast.classList.add('show');

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
    toast.classList.remove('show');
  }, 3200);
}

/* --------------------- 9. Browser notifications ------------------------ */

/**
 * Ask the browser for notification permission.
 * Safe to call anytime; returns the resulting permission string.
 */
async function requestNotificationPermission() {
  if (!NOTIFICATIONS_SUPPORTED) {
    updateNotificationStatus();
    showToast('⚠️ This browser does not support notifications.', 'warn');
    return 'unsupported';
  }

  try {
    // Some old browsers use a callback instead of returning a Promise.
    const permission = await new Promise((resolve) => {
      const result = Notification.requestPermission(resolve);
      if (result && typeof result.then === 'function') result.then(resolve);
    });
    updateNotificationStatus();
    return permission;
  } catch (err) {
    console.warn('[WaterReminder] Permission request failed.', err);
    updateNotificationStatus();
    return NOTIFICATIONS_SUPPORTED ? Notification.permission : 'unsupported';
  }
}

/** Send one browser notification. Never throws. */
function sendWaterNotification() {
  if (!NOTIFICATIONS_SUPPORTED || Notification.permission !== 'granted') return;

  const total = todayTotal();
  const remaining = Math.max(0, state.goalMl - total);
  const body = remaining > 0
    ? `Time for a drink! You've had ${formatMl(total)} of ${formatMl(state.goalMl)} today. ${formatMl(remaining)} to go.`
    : `Time for a drink! You've reached your ${formatMl(state.goalMl)} goal today — great job!`;

  try {
    new Notification('💧 Time to drink water!', {
      body,
      tag: 'water-reminder', // replaces the previous reminder instead of stacking
      renotify: true,
    });
  } catch (err) {
    console.warn('[WaterReminder] Could not show notification.', err);
  }
}

/** Are reminders actually able to fire right now? */
function remindersActive() {
  return state.reminders.enabled &&
         NOTIFICATIONS_SUPPORTED &&
         Notification.permission === 'granted';
}

/** Is `now` inside the user's reminder window (start → end, overnight ok)? */
function isWithinReminderWindow(now, startTime, endTime) {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start === null || end === null) return true;      // invalid → don't block
  if (start === end) return true;                        // same time → always on
  const current = now.getHours() * 60 + now.getMinutes();
  if (start < end) return current >= start && current <= end; // normal window
  return current >= start || current <= end;              // overnight window
}

/** Called periodically: fire a notification if it's due. */
function checkReminders() {
  if (!state.reminders.enabled) return;
  if (!NOTIFICATIONS_SUPPORTED || Notification.permission !== 'granted') return;

  const now = new Date();
  if (!isWithinReminderWindow(now, state.reminders.startTime, state.reminders.endTime)) return;

  const intervalMs = Math.max(1, Number(state.reminders.intervalMinutes) || 60) * 60 * 1000;
  const lastRaw = state.reminders.lastReminderAt ? Date.parse(state.reminders.lastReminderAt) : 0;
  const last = Number.isNaN(lastRaw) ? 0 : lastRaw;

  if (now.getTime() - last >= intervalMs) {
    sendWaterNotification();
    state.reminders.lastReminderAt = now.toISOString();
    saveState();
  }
}

function startReminderScheduler() {
  if (reminderTimer) clearInterval(reminderTimer);
  reminderTimer = setInterval(checkReminders, REMINDER_CHECK_MS);
}

/** Update the status text + button in Settings. */
function updateNotificationStatus() {
  const status = document.getElementById('notificationStatus');
  const btn = document.getElementById('enableNotificationsBtn');
  if (!status) return;

  if (!NOTIFICATIONS_SUPPORTED) {
    status.textContent = '⚠️ Notifications are not supported in this browser. You can still track water intake.';
    if (btn) btn.disabled = true;
    return;
  }

  if (btn) btn.disabled = false;

  const permission = Notification.permission;
  if (permission === 'granted') {
    status.textContent = '✅ Browser notifications are allowed.' +
      (state.reminders.enabled ? ' Reminders are on.' : ' Enable reminders above.');
  } else if (permission === 'denied') {
    status.textContent = '⛔ Notifications are blocked for this site. Re-allow them in your browser settings (see instructions below).';
  } else {
    status.textContent = '🔔 Notification permission has not been granted yet. Press “Enable browser notifications”.';
  }
}

/* ------------------------- 10. Navigation ------------------------------ */

function switchView(viewName) {
  const views = document.querySelectorAll('.view');
  views.forEach((view) => view.classList.toggle('active', view.id === `view-${viewName}`));

  const buttons = document.querySelectorAll('.nav-btn');
  buttons.forEach((btn) => btn.classList.toggle('active', btn.dataset.view === viewName));

  // Re-render the section we are showing (keeps it fresh).
  if (viewName === 'home') { renderHome(); renderCalories(); renderStreaks(); }
  if (viewName === 'history') renderHistory();
  if (viewName === 'statistics') { renderStatistics(); renderStreaks(); }
  if (viewName === 'settings') renderSettings();

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ------------------------- 11. Event listeners -------------------------- */

function attachEventListeners() {
  // --- Navigation ---
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // --- Quick-add water buttons (event delegation) ---
  const quickGrid = document.getElementById('quickAddGrid');
  if (quickGrid) {
    quickGrid.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-amount]');
      if (btn) addWater(Number(btn.dataset.amount));
    });
  }

  // --- Custom amount ---
  const customInput = document.getElementById('customAmount');
  const addCustomBtn = document.getElementById('addCustomBtn');
  if (addCustomBtn && customInput) {
    addCustomBtn.addEventListener('click', () => {
      if (addWater(customInput.value)) customInput.value = '';
    });
    // pressing Enter in the input also adds
    customInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (addWater(customInput.value)) customInput.value = '';
      }
    });
  }

  // --- History delete (event delegation) ---
  const historyList = document.getElementById('historyList');
  if (historyList) {
    historyList.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action="delete"]');
      if (btn) removeEntry(btn.dataset.id);
    });
  }

  // --- Daily goal ---
  const saveGoalBtn = document.getElementById('saveGoalBtn');
  const goalInput = document.getElementById('goalInput');
  if (saveGoalBtn && goalInput) {
    saveGoalBtn.addEventListener('click', () => setGoal(goalInput.value));
    goalInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); setGoal(goalInput.value); }
    });
  }

  // --- Reminders ---
  const reminderToggle = document.getElementById('reminderToggle');
  if (reminderToggle) {
    reminderToggle.addEventListener('change', async () => {
      state.reminders.enabled = reminderToggle.checked;

      if (reminderToggle.checked) {
        // Ask for permission when enabling; still remember the preference.
        const permission = await requestNotificationPermission();
        // First reminder fires one full interval after enabling.
        state.reminders.lastReminderAt = new Date().toISOString();
        if (permission !== 'granted') {
          showToast('⚠️ Reminders are on, but notifications are not allowed yet. See Settings.', 'warn');
        } else {
          showToast('🔔 Reminders enabled.', 'success');
        }
      } else {
        showToast('🔕 Reminders disabled.');
      }

      saveState();
      updateNotificationStatus();
      checkReminders(); // in case we're already inside the window + interval
    });
  }

  const reminderInterval = document.getElementById('reminderInterval');
  if (reminderInterval) {
    reminderInterval.addEventListener('change', () => {
      const value = Number(reminderInterval.value);
      state.reminders.intervalMinutes = REMINDER_INTERVALS_MIN.includes(value) ? value : 60;
      saveState();
      showToast(`⏰ Reminder interval set to every ${labelForInterval(state.reminders.intervalMinutes)}.`);
    });
  }

  const reminderStart = document.getElementById('reminderStart');
  if (reminderStart) {
    reminderStart.addEventListener('change', () => {
      state.reminders.startTime = isValidTimeString(reminderStart.value) ? reminderStart.value : DEFAULT_REMINDER_START;
      reminderStart.value = state.reminders.startTime; // reflect the saved/default value
      saveState();
    });
  }

  const reminderEnd = document.getElementById('reminderEnd');
  if (reminderEnd) {
    reminderEnd.addEventListener('change', () => {
      state.reminders.endTime = isValidTimeString(reminderEnd.value) ? reminderEnd.value : DEFAULT_REMINDER_END;
      reminderEnd.value = state.reminders.endTime; // reflect the saved/default value
      saveState();
    });
  }

  const enableNotificationsBtn = document.getElementById('enableNotificationsBtn');
  if (enableNotificationsBtn) {
    enableNotificationsBtn.addEventListener('click', async () => {
      const permission = await requestNotificationPermission();
      if (permission === 'granted') showToast('🔔 Notifications enabled!', 'success');
      else if (permission === 'denied') showToast('⛔ Notifications blocked. Re-allow them in browser settings.', 'warn');
    });
  }

  // --- Optional calorie tracker ---
  const customCalorie = document.getElementById('customCalorie');
  const addCalorieBtn = document.getElementById('addCalorieBtn');
  if (addCalorieBtn && customCalorie) {
    addCalorieBtn.addEventListener('click', () => {
      if (addCalories(customCalorie.value)) customCalorie.value = '';
    });
    customCalorie.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (addCalories(customCalorie.value)) customCalorie.value = '';
      }
    });
  }

  // calorie delete (event delegation)
  const calorieList = document.getElementById('calorieList');
  if (calorieList) {
    calorieList.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-action="delete-calorie"]');
      if (btn) removeCalorieEntry(btn.dataset.id);
    });
  }

  // calorie goal
  const saveCalorieGoalBtn = document.getElementById('saveCalorieGoalBtn');
  const calorieGoalInput = document.getElementById('calorieGoalInput');
  if (saveCalorieGoalBtn && calorieGoalInput) {
    saveCalorieGoalBtn.addEventListener('click', () => setCalorieGoal(calorieGoalInput.value));
    calorieGoalInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); setCalorieGoal(calorieGoalInput.value); }
    });
  }

  // --- Custom quick-add sizes ---
  const addQuickAddBtn = document.getElementById('addQuickAddBtn');
  const newQuickAddInput = document.getElementById('newQuickAddInput');
  if (addQuickAddBtn && newQuickAddInput) {
    addQuickAddBtn.addEventListener('click', () => { if (addQuickAddSize(newQuickAddInput.value)) newQuickAddInput.value = ''; });
    newQuickAddInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); if (addQuickAddSize(newQuickAddInput.value)) newQuickAddInput.value = ''; }
    });
  }

  const quickAddSettingsList = document.getElementById('quickAddSettingsList');
  if (quickAddSettingsList) {
    quickAddSettingsList.addEventListener('click', (event) => {
      const btn = event.target.closest('button.chip-remove');
      if (btn) removeQuickAddSize(Number(btn.dataset.index));
    });
  }

  const resetQuickAddBtn = document.getElementById('resetQuickAddBtn');
  if (resetQuickAddBtn) resetQuickAddBtn.addEventListener('click', resetQuickAddSizes);

  // --- Smart goal (body weight) ---
  const weightInput = document.getElementById('weightKgInput');
  if (weightInput) {
    weightInput.addEventListener('input', updateSmartGoalSuggestion);
    weightInput.addEventListener('change', () => setWeight(weightInput.value));
  }
  const applySmartGoalBtn = document.getElementById('applySmartGoalBtn');
  if (applySmartGoalBtn) applySmartGoalBtn.addEventListener('click', applySmartGoal);

  // --- Backup & restore ---
  const exportDataBtn = document.getElementById('exportDataBtn');
  if (exportDataBtn) exportDataBtn.addEventListener('click', exportData);

  const importDataBtn = document.getElementById('importDataBtn');
  const importFileInput = document.getElementById('importFileInput');
  if (importDataBtn && importFileInput) {
    importDataBtn.addEventListener('click', () => importFileInput.click());
    importFileInput.addEventListener('change', () => {
      importData(importFileInput.files && importFileInput.files[0]);
      importFileInput.value = ''; // allow re-importing the same file
    });
  }

  // --- Reset data ---
  const resetDataBtn = document.getElementById('resetDataBtn');
  if (resetDataBtn) resetDataBtn.addEventListener('click', resetAllData);
}

function labelForInterval(minutes) {
  if (minutes === 30) return '30 minutes';
  if (minutes === 120) return '2 hours';
  return '1 hour';
}

/* ----------------------------- small helpers ---------------------------- */

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function setStyleWidth(id, value) {
  const el = document.getElementById(id);
  if (el) el.style.width = value;
}

function setStyleHeight(id, value) {
  const el = document.getElementById(id);
  if (el) el.style.height = value;
}

function setInputValue(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value;
}

/* --------------------------- new-day detection -------------------------- */

/**
 * If the local day changed since we last checked, note it.
 * Today's total resets automatically (it's derived from `entries`);
 * history is preserved. Returns true if a new day just started.
 */
function checkNewDay() {
  const key = dayKey();
  const previous = state.lastActiveDate;
  state.lastActiveDate = key;
  saveState();

  if (previous && previous !== key) {
    showToast('🌅 A new day has started. Today resets to 0 — your history is preserved!');
    return true;
  }
  return false;
}

function startClockWatcher() {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(() => {
    updateDateHeader();
    // A new day → full re-render; otherwise just refresh Home's numbers.
    // (We avoid re-rendering Settings so we never clobber a field being edited.)
    if (checkNewDay()) render();
    else renderHome();
  }, CLOCK_CHECK_MS);
}

/* ------------------------------- quick add ------------------------------ */

function buildQuickAddButtons() {
  const grid = document.getElementById('quickAddGrid');
  if (!grid) return;

  grid.textContent = '';
  const sizes = (state.quickAddMl && state.quickAddMl.length) ? state.quickAddMl : QUICK_ADD_AMOUNTS_ML;
  for (const amount of sizes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-add-btn';
    btn.dataset.amount = String(amount);
    btn.textContent = `+ ${amount} ml`;
    btn.setAttribute('aria-label', `Add ${amount} ml of water`);
    grid.appendChild(btn);
  }
}

/* --------------------------------- 12. Init ----------------------------- */

function init() {
  try {
    buildQuickAddButtons();
    attachEventListeners();
    checkNewDay();          // detect day change + seed lastActiveDate
    render();               // restore everything from Local Storage
    startReminderScheduler();
    startClockWatcher();
    checkReminders();       // in case a reminder is already due
  } catch (err) {
    // Last-resort guard: never leave a blank page / console error spam.
    console.error('[WaterReminder] Initialization error.', err);
    showToast('⚠️ Something went wrong loading the app. Please refresh.', 'warn');
  }
}

document.addEventListener('DOMContentLoaded', init);
