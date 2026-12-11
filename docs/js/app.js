// FoodTally user interface. Data rules live in nutrition.js / store.js; this file renders screens,
// handles taps and only updates the screen after a save has really succeeded.
import { BUILD } from './version.js?v=2.0.1';
import {
  addDays, addMonths, dayKey, daysBetween, deepClone, esc, fmtKcal, fmtNum, fmtSigned, isDayKey, monthKey, parseDay,
  parseNumber, parseQuantity, plainNumber, uid,
} from './util.js?v=2.0.1';
import {
  MEALS, MEAL_IDS, NUTRIENTS, LIMITS, cleanNutrients, convertQty, entryAmountText, entryNutrients, goalFor, isPartial,
  itemFromEntry, makeEntry, mealTitle, normalizeRef, portionFactor, rollingAverage, scaleN, servingLabel, setGoalFrom,
  sumNutrients, totalsByDay, unitsFor, validateKcal, validateQty, fmtServings,
} from './nutrition.js?v=2.0.1';
import { createFoodList, rankFoods } from './search.js?v=2.0.1';
import { createUsdaClient } from './usda.js?v=2.0.1';
import { DataError, SaveError, Store, defaultState, makeBackup, parseBackup, summarize } from './store.js?v=2.0.1';
import { dailyTotalsCsv, foodLogCsv, weightsCsv } from './csv.js?v=2.0.1';
import { calorieChart, weightChart } from './charts.js?v=2.0.1';

window.__foodtallyStarted = true; // tells the startup watchdog in index.html that the code loaded

/* ============================ State ============================ */

const KG_PER_LB = 0.45359237;
const RANGES = [
  { id: '7D', days: 7 }, { id: '30D', days: 30 }, { id: '90D', days: 90 }, { id: '1Y', days: 365 }, { id: 'All', days: null },
];
const SOURCE_LABEL = { builtin: 'FoodTally food list', usda: 'USDA FoodData Central', custom: 'My food', recent: 'Logged before' };

const store = new Store();
let state = null; // last successfully saved state; the only source of truth for rendering

const ui = {
  tab: 'diary',
  date: dayKey(),
  today: dayKey(),
  historyMonth: monthKey(dayKey()) + '-01',
  historyRange: '30D',
  progressRange: '90D',
  update: null, // { worker, version } when a new version is ready
};

const foods = createFoodList({ url: `foods.json?v=${BUILD}`, onChange: () => refreshAddIfOpen() });
const usda = createUsdaClient();
const itemRegistry = new Map();

const $ = (sel, root = document) => root.querySelector(sel);
const unit = () => state.settings.unit;
const fromKg = (kg) => (unit() === 'lb' ? kg / KG_PER_LB : kg);
const toKg = (v) => (unit() === 'lb' ? v * KG_PER_LB : v);
const goalOn = (date) => goalFor(state.goals, date);
const entriesOn = (date) => state.entries.filter((e) => e.date === date).sort((a, b) => a.ts - b.ts);
const isStandalone = () => window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;

/** Saves a modified copy of the state. The screen state only changes if the write succeeds. */
async function commit(mutate, options) {
  const next = deepClone(state);
  mutate(next);
  next.entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts - b.ts));
  await store.commit(next, options);
  state = next;
  return next;
}

/** Runs a save from a button: prevents double taps, shows errors, keeps the form open on failure. */
async function guardedSave(button, fn) {
  if (button && button.dataset.busy) return false;
  if (button) {
    button.dataset.busy = '1';
    button.disabled = true;
  }
  try {
    await fn();
    return true;
  } catch (err) {
    console.error(err);
    showError(err instanceof SaveError ? err.message : `Something went wrong: ${err.message || err}`);
    return false;
  } finally {
    if (button && button.isConnected) {
      delete button.dataset.busy;
      button.disabled = false;
      refreshCurrentPageValidity();
    }
  }
}

function showError(message) {
  const el = $('#sheet-root .sheet-error') || null;
  if (el) {
    el.textContent = message;
    el.hidden = false;
  }
  toast(message, { tone: 'error', duration: 6000 });
}

/* ============================ Toasts ============================ */

let toastTimer = null;
function toast(message, { actionLabel = null, onAction = null, tone = 'info', duration = 2200 } = {}) {
  const el = $('#toast');
  el.className = `show ${tone}`;
  el.innerHTML = `<span>${esc(message)}</span>${actionLabel ? `<button type="button" class="toast-action">${esc(actionLabel)}</button>` : ''}`;
  if (actionLabel) {
    el.querySelector('.toast-action').addEventListener('click', () => {
      el.className = '';
      onAction();
    }, { once: true });
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = '';
  }, actionLabel ? Math.max(duration, 5000) : duration);
}

/* ============================ Formatting helpers ============================ */

function dayTitle(key) {
  const t = dayKey();
  if (key === t) return 'Today';
  if (key === addDays(t, -1)) return 'Yesterday';
  if (key === addDays(t, 1)) return 'Tomorrow';
  return parseDay(key).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
const longDate = (key) => parseDay(key).toLocaleDateString(undefined, {
  weekday: 'long', month: 'long', day: 'numeric', ...(key.slice(0, 4) === dayKey().slice(0, 4) ? {} : { year: 'numeric' }),
});
const shortDate = (key) => parseDay(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function fmtNutrient(totals, k, u) {
  const v = totals[k];
  if (v == null) return '—';
  return `${fmtNum(v, v < 1 ? 2 : v < 10 ? 1 : 0)} ${u}`;
}

function nutrientRows(n, { totals = false } = {}) {
  const rows = NUTRIENTS.map((f) => {
    const partial = totals && isPartial(n, f.k);
    return `<div class="row"><span class="grow ${f.sub ? 'indent' : ''}">${f.name}</span>
      <span class="value num">${fmtNutrient(n, f.k, f.unit)}${partial ? ' <span class="tag">partial</span>' : ''}</span></div>`;
  }).join('');
  return rows;
}

function macroLine(n) {
  const parts = [['P', n.protein], ['C', n.carbs], ['F', n.fat]].filter(([, v]) => v != null);
  return parts.length ? parts.map(([l, v]) => `${l} ${fmtNum(v, v < 10 ? 1 : 0)}g`).join(' · ') : '';
}

function seg(group, options, current, { action = 'seg', label = '' } = {}) {
  return `<div class="seg" role="radiogroup" aria-label="${esc(label || group)}">${options.map(([value, text]) =>
    `<button type="button" role="radio" aria-checked="${value === current}" class="${value === current ? 'on' : ''}"
      data-action="${action}" data-group="${esc(group)}" data-value="${esc(value)}">${esc(text)}</button>`).join('')}</div>`;
}

function statsGrid(items) {
  return `<div class="stats-grid">${items.map(([label, value, note]) =>
    `<div><b>${value}</b><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`).join('')}</div>`;
}

function ringSVG(eaten, goal) {
  const p = goal > 0 ? eaten / goal : 0;
  const r = 52;
  const c = 2 * Math.PI * r;
  return `<svg viewBox="0 0 120 120" class="ring" aria-hidden="true">
    <circle cx="60" cy="60" r="${r}" class="ring-track"/>
    <circle cx="60" cy="60" r="${r}" class="ring-fill ${p > 1 ? 'over' : ''}" stroke-dasharray="${(Math.min(p, 1) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/>
  </svg>`;
}

const ICONS = {
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/></svg>',
};

/* ============================ Main screens ============================ */

function render() {
  if (!state) return;
  itemRegistry.clear();
  const screen = $('#screen');
  const html = ui.tab === 'history' ? renderHistory() : ui.tab === 'progress' ? renderProgress() : ui.tab === 'settings' ? renderSettings() : renderDiary();
  screen.innerHTML = renderBanners() + html;
  document.querySelectorAll('#tabbar .tab').forEach((t) => {
    const on = t.dataset.tab === ui.tab;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  mountScreen();
}

function renderBanners() {
  let h = '';
  if (ui.update) {
    h += `<div class="banner update"><span class="icon">✨</span><div class="grow"><b>A new version of FoodTally is ready</b>
      <p>Update now; your log is kept.</p></div><button class="btn small" data-action="apply-update">Update</button></div>`;
  }
  if (ui.tab === 'diary' && !isStandalone() && !state.settings.hideInstallHint) {
    h += `<div class="banner"><span class="icon">📲</span><div class="grow"><b>Add FoodTally to your Home Screen</b>
      <p>In Safari tap Share, then “Add to Home Screen”. Always open it from there: the Home Screen app keeps its own log.</p></div>
      <button class="close" data-action="dismiss-install" aria-label="Dismiss">✕</button></div>`;
  }
  return h;
}

function mountScreen() {
  const picker = $('#diary-date');
  if (picker) {
    picker.addEventListener('change', () => {
      if (isDayKey(picker.value)) {
        ui.date = picker.value;
        render();
      }
    });
  }
}

/* ---------- Diary (Today) ---------- */

function renderDiary() {
  const date = ui.date;
  const entries = entriesOn(date);
  const totals = sumNutrients(entries.map(entryNutrients));
  const goal = goalOn(date);
  const remaining = goal.kcal - totals.kcal;
  const isToday = date === dayKey();
  let h = `<header class="diary-head">
    <div class="date-nav">
      <button class="icon-btn" data-action="day-step" data-dir="-1" aria-label="Previous day">${ICONS.left}</button>
      <div class="date-title">
        <div class="eyebrow">${esc(longDate(date))}</div>
        <h1>${esc(dayTitle(date))}</h1>
        <input type="date" id="diary-date" value="${date}" aria-label="Choose a date">
      </div>
      <button class="icon-btn" data-action="day-step" data-dir="1" aria-label="Next day">${ICONS.right}</button>
    </div>
    <button class="round-btn" data-action="add-food" data-meal="" aria-label="Add food">${ICONS.plus}</button>
  </header>`;
  if (!isToday) h += `<button class="pill" data-action="go-today">Back to today</button>`;

  h += `<section class="card" aria-label="Calories">
    <div class="summary">
      <div class="ring-wrap">${ringSVG(totals.kcal, goal.kcal)}
        <div class="ring-label"><b>${fmtKcal(Math.abs(remaining))}</b><span>${remaining >= 0 ? 'left' : 'over'}</span></div>
      </div>
      <div class="summary-stats">
        <div><span>Eaten</span><b>${fmtKcal(totals.kcal)} kcal</b></div>
        <div><span>Goal</span><b>${fmtKcal(goal.kcal)} kcal</b></div>
        <div><span>${remaining >= 0 ? 'Remaining' : 'Over by'}</span><b>${fmtKcal(Math.abs(remaining))} kcal</b></div>
      </div>
    </div>
    <div class="macros">${[['protein', 'Protein', 'p'], ['carbs', 'Carbs', 'c'], ['fat', 'Fat', 'f']].map(([k, label, cls]) => {
      const v = totals[k];
      const target = goal[k];
      const pct = target && v != null ? Math.min(100, (v / target) * 100) : 0;
      return `<div class="macro ${cls}"><b>${v == null ? '—' : fmtNum(v, 0) + ' g'}${target ? `<small> / ${target} g</small>` : ''}</b>
        <span>${label}${isPartial(totals, k) ? ' <span class="tag">partial</span>' : ''}</span>
        ${target ? `<div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(0)}%"></div></div>` : ''}</div>`;
    }).join('')}</div>
  </section>`;

  if (state.settings.trackWeight) {
    const kg = state.weights[date];
    h += `<div class="group"><button class="row" data-action="weight" data-date="${date}">
      <span class="icon">⚖️</span><span class="grow">Weight</span>
      ${kg ? `<span class="value num">${fmtNum(fromKg(kg))} ${unit()}</span>` : '<span class="accent">Log weight</span>'}<span class="chev"></span>
    </button></div>`;
  }

  const yesterday = addDays(date, -1);
  for (const meal of MEALS) {
    const list = entries.filter((e) => e.meal === meal.id);
    const kcal = list.reduce((s, e) => s + entryNutrients(e).kcal, 0);
    h += `<div class="group-title"><span>${meal.icon} ${meal.title}</span>${list.length ? `<span class="num">${fmtKcal(kcal)} kcal</span>` : ''}</div><div class="group">`;
    for (const e of list) {
      const n = entryNutrients(e);
      h += `<button class="row" data-action="edit-entry" data-id="${esc(e.id)}">
        <div class="grow"><div class="name">${esc(e.name)}${e.brand ? ` <span class="sub">· ${esc(e.brand)}</span>` : ''}</div>
          <div class="sub one">${esc(entryAmountText(e))}</div></div>
        <div class="kcal">${fmtKcal(n.kcal)} kcal${e.kcalOverride != null ? '<div class="sub">your value</div>' : ''}</div>
      </button>`;
    }
    if (!list.length) {
      const prev = state.entries.filter((e) => e.date === yesterday && e.meal === meal.id);
      if (prev.length) {
        const pk = prev.reduce((s, e) => s + entryNutrients(e).kcal, 0);
        h += `<button class="row" data-action="copy-meal" data-meal="${meal.id}"><span class="icon">↻</span>
          <span class="grow accent">Copy ${esc(dayTitle(yesterday).toLowerCase() === 'yesterday' ? 'yesterday’s' : shortDate(yesterday))} ${meal.title.toLowerCase()}</span>
          <span class="value">${prev.length} item${prev.length === 1 ? '' : 's'} · ${fmtKcal(pk)} kcal</span></button>`;
      }
    }
    h += `<button class="row add-row" data-action="add-food" data-meal="${meal.id}"><span class="icon accent">＋</span>
      <span class="grow accent">Add to ${meal.title}</span></button></div>`;
  }

  if (entries.length) {
    h += `<div class="group-title"><span>Nutrition totals</span></div><div class="group">${nutrientRows(totals, { totals: true })}</div>`;
    if (NUTRIENTS.some((f) => isPartial(totals, f.k))) {
      h += `<p class="footnote">“Partial” means some foods have no data for that nutrient, so the real total may be higher. “—” means no food logged that nutrient.</p>`;
    }
  }
  return h;
}

/* ---------- History ---------- */

function rangeStart(rangeId, firstKey) {
  const r = RANGES.find((x) => x.id === rangeId) || RANGES[1];
  if (r.days) return addDays(dayKey(), -(r.days - 1));
  return firstKey && firstKey < dayKey() ? firstKey : dayKey();
}

function firstLoggedDate() {
  const keys = [state.entries[0] && state.entries[0].date, Object.keys(state.weights).sort()[0]].filter(Boolean).sort();
  return keys[0] || null;
}

function renderHistory() {
  const today = dayKey();
  const month = ui.historyMonth;
  const totals = totalsByDay(state.entries);
  const first = parseDay(month);
  const startPad = first.getDay();
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const monthLabel = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));

  let h = `<header class="large-title"><h1>History</h1></header>
  <section class="card calendar" aria-label="Calendar">
    <div class="cal-head">
      <button class="icon-btn" data-action="month-step" data-dir="-1" aria-label="Previous month">${ICONS.left}</button>
      <b>${esc(monthLabel)}</b>
      <button class="icon-btn" data-action="month-step" data-dir="1" aria-label="Next month" ${monthKey(month) >= monthKey(today) ? 'disabled' : ''}>${ICONS.right}</button>
    </div>
    <div class="cal-grid">${weekdays.map((w) => `<span class="cal-wd">${esc(w)}</span>`).join('')}`;
  for (let i = 0; i < startPad; i++) h += '<span></span>';
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${month.slice(0, 8)}${String(d).padStart(2, '0')}`;
    const t = totals.get(key);
    const future = key > today;
    const over = t && t.n.kcal > goalOn(key).kcal;
    h += `<button class="cal-day ${key === today ? 'today' : ''} ${t ? (over ? 'over' : 'logged') : ''}" data-action="open-day" data-date="${key}"
      ${future ? 'disabled' : ''} aria-label="${esc(longDate(key))}${t ? `, ${fmtKcal(t.n.kcal)} calories` : ', nothing logged'}">
      <span class="cal-num">${d}</span><span class="cal-kcal">${t ? fmtKcalCompact(t.n.kcal) : ''}</span></button>`;
  }
  h += `</div><p class="cal-legend"><span class="dot logged"></span> at or under goal <span class="dot over"></span> over goal · tap any day to open it</p></section>`;

  const startKey = rangeStart(ui.historyRange, firstLoggedDate());
  const inRange = [...totals.values()].filter((t) => t.date >= startKey && t.date <= today).sort((a, b) => (a.date < b.date ? -1 : 1));
  const rangeDays = daysBetween(startKey, today) + 1;
  h += `<div class="group-title"><span>Calories</span></div>`;
  h += seg('historyRange', RANGES.map((r) => [r.id, r.id]), ui.historyRange, { action: 'range', label: 'Time range' });
  if (!inRange.length) {
    h += `<div class="card empty"><p>No food logged in this period.</p></div>`;
    return h;
  }
  const values = inRange.map((t) => t.n.kcal);
  const avg = values.reduce((a, b) => a + b, 0) / inRange.length;
  const atOrUnder = inRange.filter((t) => t.n.kcal <= goalOn(t.date).kcal).length;
  h += `<section class="card">${calorieChart({
    totals: inRange.map((t) => ({ key: t.date, kcal: t.n.kcal })), startKey, endKey: today, goalFor: (k) => goalOn(k).kcal,
  })}
  ${statsGrid([
    ['Average per logged day', `${fmtKcal(avg)} kcal`, `over ${inRange.length} logged day${inRange.length === 1 ? '' : 's'}`],
    ['Days logged', `${inRange.length} of ${rangeDays}`, rangeDays - inRange.length ? `${rangeDays - inRange.length} with nothing logged` : 'every day'],
    ['At or under goal', `${atOrUnder} of ${inRange.length}`, 'logged days'],
    ['Highest day', `${fmtKcal(Math.max(...values))} kcal`],
  ])}</section>
  <p class="footnote">Days with nothing logged are left out of averages; they show as gaps in the chart.</p>`;
  return h;
}

const fmtKcalCompact = (v) => (v >= 1000 ? fmtNum(v / 1000, 1) + 'k' : fmtNum(v, 0));

/* ---------- Progress ---------- */

function renderProgress() {
  const s = state.settings;
  const today = dayKey();
  const startKey = rangeStart(ui.progressRange, firstLoggedDate());
  const u = unit();
  let h = `<header class="large-title"><h1>Progress</h1></header>`;
  h += seg('progressRange', RANGES.map((r) => [r.id, r.id]), ui.progressRange, { action: 'range', label: 'Time range' });

  const weights = Object.keys(state.weights).filter((k) => k >= startKey && k <= today).sort()
    .map((k) => ({ key: k, value: fromKg(state.weights[k]) }));
  if (s.trackWeight) {
    const goalW = state.goalWeightKg != null ? fromKg(state.goalWeightKg) : null;
    h += `<div class="group-title"><span>Weight</span></div><section class="card">`;
    if (weights.length) {
      const avg = rollingAverage(weights, 7);
      const latest = weights[weights.length - 1].value;
      const latestAvg = avg[avg.length - 1].value;
      const items = [
        ['Latest', `${fmtNum(latest)} ${u}`, shortDate(weights[weights.length - 1].key)],
        ['7-day average', `${fmtNum(latestAvg)} ${u}`],
        ['Change', weights.length > 1 ? `${fmtSigned(latest - weights[0].value)} ${u}` : '—', weights.length > 1 ? `since ${shortDate(weights[0].key)}` : 'needs 2 weigh-ins'],
      ];
      if (goalW != null) {
        const diff = latestAvg - goalW;
        items.push(['Goal', `${fmtNum(goalW)} ${u}`, Math.abs(diff) < 0.1 ? 'reached' : `${fmtNum(Math.abs(diff))} ${u} to go`]);
      }
      h += weightChart({ points: weights, average: avg, goal: goalW });
      h += `<p class="chart-key"><span class="dot weigh"></span> weigh-ins <span class="line"></span> 7-day average${goalW != null ? ' <span class="dash"></span> goal' : ''}</p>`;
      h += statsGrid(items);
    } else {
      h += `<p class="muted">No weigh-ins in this period.</p>`;
    }
    h += `<div class="card-actions"><button class="btn secondary" data-action="weight" data-date="${today}" data-allowdate="1">＋ Log weight</button></div></section>`;
  } else {
    h += `<section class="card" style="margin-top:12px"><b>Weight tracking is off</b>
      <p class="muted">Turn it on to log your weight and see it next to your calorie intake.</p>
      <button class="btn" data-action="enable-weight">Turn on weight tracking</button></section>`;
  }

  const totals = [...totalsByDay(state.entries).values()].filter((t) => t.date >= startKey && t.date <= today).sort((a, b) => (a.date < b.date ? -1 : 1));
  const rangeDays = daysBetween(startKey, today) + 1;
  h += `<div class="group-title"><span>Calorie intake</span></div><section class="card">`;
  if (totals.length) {
    const avg = totals.reduce((a, t) => a + t.n.kcal, 0) / totals.length;
    const goalAvg = totals.reduce((a, t) => a + goalOn(t.date).kcal, 0) / totals.length;
    const diff = avg - goalAvg;
    h += calorieChart({
      totals: totals.map((t) => ({ key: t.date, kcal: t.n.kcal })), startKey, endKey: today, goalFor: (k) => goalOn(k).kcal,
      average: rollingAverage(totals.map((t) => ({ key: t.date, value: t.n.kcal })), 7),
    });
    h += `<p class="chart-key"><span class="dot bar"></span> daily total <span class="line"></span> 7-day average <span class="dash"></span> goal</p>`;
    h += statsGrid([
      ['Average per logged day', `${fmtKcal(avg)} kcal`, `${totals.length} of ${rangeDays} days logged`],
      ['vs. goal', `${diff >= 0 ? '+' : '−'}${fmtKcal(Math.abs(diff))} kcal`, 'per logged day'],
    ]);
  } else {
    h += `<p class="muted">No food logged in this period.</p>`;
  }
  h += `</section>`;

  if (s.trackWeight && weights.length >= 2) {
    const first = weights[0];
    const last = weights[weights.length - 1];
    const change = last.value - first.value;
    const days = Math.max(1, daysBetween(first.key, last.key));
    const same = totals.filter((t) => t.date >= first.key && t.date <= last.key);
    let text = `From ${esc(shortDate(first.key))} to ${esc(shortDate(last.key))} your weight changed by <b>${fmtSigned(change)} ${u}</b>
      (about ${fmtSigned((change / days) * 7)} ${u} a week).`;
    if (same.length) {
      const avg = same.reduce((a, t) => a + t.n.kcal, 0) / same.length;
      text += ` On the ${same.length} of ${days + 1} days you logged food, you averaged <b>${fmtKcal(avg)} kcal</b>.`;
    }
    h += `<div class="group-title"><span>Summary</span></div><section class="card"><p class="summary-text">${text}</p></section>`;
  }

  if (s.trackWeight && weights.length) {
    h += `<div class="group-title"><span>Weigh-ins</span></div><div class="group">${weights.slice().reverse().map((w) =>
      `<button class="row" data-action="weight" data-date="${w.key}"><span class="grow">${esc(dayTitle(w.key))}</span>
        <span class="value num">${fmtNum(w.value)} ${u}</span><span class="chev"></span></button>`).join('')}</div>
      <p class="footnote">Tap a weigh-in to change or delete it.</p>`;
  }
  return h;
}

/* ---------- Settings ---------- */

function renderSettings() {
  const s = state.settings;
  const g = goalOn(dayKey());
  const u = unit();
  const lastBackup = state.meta.lastBackupAt ? new Date(state.meta.lastBackupAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never';
  const macroRow = (k, label) => `<div class="row"><label class="grow" for="goal-${k}">${label}</label>
    <input class="field num" id="goal-${k}" data-goal="${k}" inputmode="numeric" placeholder="Off" value="${g[k] ?? ''}"><span class="unit">g</span></div>`;
  return `<header class="large-title"><h1>Settings</h1></header>

  <div class="group-title"><span>Goals</span></div>
  <div class="group">
    <div class="row"><label class="grow" for="goal-kcal">Calories per day</label>
      <input class="field num" id="goal-kcal" data-goal="kcal" inputmode="numeric" value="${g.kcal}">
      <span class="unit">kcal</span></div>
    ${macroRow('protein', 'Protein target')}
    ${macroRow('carbs', 'Carb target')}
    ${macroRow('fat', 'Fat target')}
    ${s.trackWeight ? `<div class="row"><label class="grow" for="goal-weight">Goal weight</label>
      <input class="field num" id="goal-weight" inputmode="decimal" placeholder="Off" value="${state.goalWeightKg != null ? plainNumber(fromKg(state.goalWeightKg), 1) : ''}">
      <span class="unit">${u}</span></div>` : ''}
  </div>
  <p class="footnote">Goal changes apply from today on; earlier days keep the goals they had. Leave a target blank to turn it off.</p>

  <div class="group-title"><span>Preferences</span></div>
  <div class="group">
    <label class="row"><span class="grow">Track my weight</span><input type="checkbox" class="switch" data-setting="trackWeight" ${s.trackWeight ? 'checked' : ''}></label>
    ${s.trackWeight ? `<div class="row"><span class="grow">Weight units</span><div style="width:140px">${seg('unit', [['lb', 'lb'], ['kg', 'kg']], s.unit, { action: 'set-unit', label: 'Weight units' })}</div></div>` : ''}
  </div>

  <div class="group-title"><span>Food sources</span></div>
  <div class="group">
    <label class="row"><span class="grow">Search the USDA database online</span><input type="checkbox" class="switch" data-setting="online" ${s.online ? 'checked' : ''}></label>
    ${s.online ? `<div class="row"><label for="api-key">API key</label><input class="field" id="api-key" value="${esc(s.apiKey)}" placeholder="Optional"
      autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off"></div>
    <a class="row" href="https://api.data.gov/signup/" target="_blank" rel="noopener"><span class="grow accent">Get a free API key</span><span class="chev"></span></a>` : ''}
    <button class="row" data-action="my-foods"><span class="grow">My Foods</span><span class="value">${state.customFoods.length}</span><span class="chev"></span></button>
  </div>
  <p class="footnote">Without a key, USDA’s shared demo key allows about 30 searches an hour. A free personal key allows 1,000. The built-in food list works offline.</p>

  <div class="group-title"><span>Data</span></div>
  <div class="group">
    <button class="row" data-action="backup"><span class="grow">Back up now</span><span class="value">Last: ${esc(lastBackup)}</span><span class="chev"></span></button>
    <button class="row" data-action="restore"><span class="grow">Restore from a backup…</span><span class="chev"></span></button>
    <button class="row" data-action="snapshots"><span class="grow">Recovery snapshots</span><span class="chev"></span></button>
  </div>
  <div class="group">
    <button class="row" data-action="export" data-kind="daily"><span class="grow">Export daily totals (CSV)</span><span class="chev"></span></button>
    <button class="row" data-action="export" data-kind="food"><span class="grow">Export food log (CSV)</span><span class="chev"></span></button>
    <button class="row" data-action="export" data-kind="weights"><span class="grow">Export weights (CSV)</span><span class="chev"></span></button>
  </div>
  <div class="group"><button class="row" data-action="erase"><span class="grow danger">Erase all data…</span></button></div>
  <p class="footnote">Your log is stored only on this iPhone, in the Home Screen app. Back up now and then (to Files or iCloud Drive) so you don’t lose it if the app is deleted.</p>

  <div class="group-title"><span>About</span></div>
  <div class="group">
    <div class="row"><span class="grow">Version</span><span class="value" id="build-version">${esc(BUILD)}</span></div>
    <div class="row"><span class="grow">Entries logged</span><span class="value num">${fmtNum(state.entries.length, 0)}</span></div>
    <div class="row"><span class="grow">Storage</span><span class="value">${esc(store.kind)}</span></div>
    <button class="row" data-action="check-update"><span class="grow accent">Check for updates</span></button>
    <a class="row" href="https://github.com/M0998001/FoodTally" target="_blank" rel="noopener"><span class="grow accent">Source code on GitHub</span><span class="chev"></span></a>
  </div>
  <p class="footnote">Nutrition values are estimates. Food data: USDA FoodData Central. FoodTally isn’t medical advice.</p>`;
}

/* ============================ Sheets ============================ */

const sheet = { pages: [] };
const topPage = () => sheet.pages[sheet.pages.length - 1] || null;
const PAGES = {};
let historyDepth = 0; // browser history entries pushed for open sheet pages

function openSheet(page) {
  if (sheet.pages.length) closeSheetNow();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="backdrop"></div><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-page"></div></div>`;
  sheet.pages = [page];
  document.body.classList.add('sheet-open');
  pushHistory();
  renderSheetPage();
  updateViewport();
  requestAnimationFrame(() => {
    root.querySelector('.backdrop')?.classList.add('open');
    root.querySelector('.sheet')?.classList.add('open');
  });
}

function pushPage(page) {
  if (!sheet.pages.length) return openSheet(page);
  blurActive();
  sheet.pages.push(page);
  pushHistory();
  renderSheetPage();
}

function pushHistory() {
  try {
    history.pushState({ foodtallySheet: sheet.pages.length }, '');
    historyDepth += 1;
  } catch {
    /* history not available: buttons still work */
  }
}

/** Back button / swipe back / Escape: go back one page, or close the sheet. */
function goBack() {
  if (!sheet.pages.length) return;
  if (historyDepth > 0) history.back(); // handled in popstate
  else popPageNow();
}

/** Close the whole sheet (after Save, or Cancel). */
function closeSheet() {
  if (!sheet.pages.length) return;
  if (historyDepth > 0) {
    const n = historyDepth;
    historyDepth = 0;
    ignorePops += 1;
    history.go(-n);
  }
  closeSheetNow();
}

let ignorePops = 0;
window.addEventListener('popstate', (e) => {
  if (ignorePops > 0) {
    ignorePops -= 1;
    return;
  }
  const target = (e.state && e.state.foodtallySheet) || 0;
  historyDepth = Math.max(0, target);
  if (!sheet.pages.length) return;
  if (target <= 0) closeSheetNow();
  else while (sheet.pages.length > target) popPageNow();
});

function popPageNow() {
  const page = sheet.pages.pop();
  if (page) disposePage(page);
  if (!sheet.pages.length) closeSheetNow();
  else renderSheetPage();
}

function disposePage(p) {
  p.closed = true;
  clearTimeout(p.timer);
  if (p.ctrl) p.ctrl.abort();
}

function closeSheetNow() {
  const root = $('#sheet-root');
  sheet.pages.forEach(disposePage);
  sheet.pages = [];
  document.body.classList.remove('sheet-open');
  blurActive();
  const s = root.querySelector('.sheet');
  const b = root.querySelector('.backdrop');
  s?.classList.remove('open');
  b?.classList.remove('open');
  const old = root.firstElementChild;
  setTimeout(() => {
    if (!sheet.pages.length && root.firstElementChild === old) root.innerHTML = '';
  }, 320);
  render();
}

function renderSheetPage() {
  const page = topPage();
  const el = $('#sheet-root .sheet-page');
  if (!page || !el) return;
  el.innerHTML = PAGES[page.type].render(page);
  el.scrollTop = 0;
  PAGES[page.type].mount?.(page, el);
  refreshCurrentPageValidity();
}

function refreshCurrentPageValidity() {
  const page = topPage();
  if (page && PAGES[page.type].validate) PAGES[page.type].validate(page);
}

function blurActive() {
  if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) document.activeElement.blur();
}

function sheetBar({ left = 'Cancel', leftAction = 'sheet-close', title, right, rightAction }) {
  return `<header class="sheet-bar">
    <button class="left" data-action="${leftAction}">${esc(left)}</button>
    <h2>${esc(title)}</h2>
    ${right ? `<button class="right" id="sheet-primary-top" data-action="${rightAction}">${esc(right)}</button>` : '<span></span>'}
  </header>`;
}

/* ---------- Add food: search ---------- */

PAGES.add = {
  render(p) {
    return `${sheetBar({ title: p.meal ? `Add to ${mealTitle(p.meal)}` : 'Add Food' })}
      <div class="search-wrap"><div class="search">${ICONS.search}
        <input id="food-search" type="search" placeholder="Search foods" value="${esc(p.query)}" aria-label="Search foods"
          autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search">
        <button class="clear" data-action="clear-search" aria-label="Clear search" ${p.query ? '' : 'hidden'}>✕</button>
      </div>
      ${p.date !== dayKey() ? `<p class="sheet-note">Adding to ${esc(longDate(p.date))}</p>` : ''}</div>
      <div class="sheet-body" id="add-results"></div>`;
  },
  mount(p, el) {
    const input = $('#food-search', el);
    input.addEventListener('input', () => {
      p.query = input.value;
      $('.clear', el).hidden = !p.query;
      scheduleOnlineSearch(p);
      refreshAdd(p);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
    // Dismiss the keyboard when the user drags the results (not on taps).
    $('#add-results', el).addEventListener('touchmove', () => {
      if (document.activeElement === input) input.blur();
    }, { passive: true });
    refreshAdd(p);
    if (foods.state.status === 'idle') foods.load();
    if (p.focus) {
      p.focus = false;
      input.focus({ preventScroll: true });
    }
  },
};

function refreshAddIfOpen() {
  const p = topPage();
  if (p && p.type === 'add' && !p.closed) refreshAdd(p);
}

function foodRow(item, { quick = false } = {}) {
  itemRegistry.set(item.key, item);
  const ref = normalizeRef(item);
  const parts = [item.brand, servingLabel(ref), item.provenance?.quality || (item.source === 'builtin' ? 'Estimated' : null)].filter(Boolean).join(' · ');
  const macros = macroLine(item.n);
  const main = `<button class="row" data-action="pick-food" data-key="${esc(item.key)}">
    <div class="grow"><div class="name">${esc(item.name)}</div><div class="sub one">${esc(parts)}</div>${macros ? `<div class="sub one">${esc(macros)}</div>` : ''}</div>
    <span class="value num">${fmtKcal(item.n.kcal)} kcal</span>${quick ? '' : '<span class="chev"></span>'}</button>`;
  if (!quick) return main;
  const last = item.last;
  const lastText = last ? (last.unit === 'serving' ? `${fmtServings(last.qty)} serving${last.qty === 1 ? '' : 's'}` : `${fmtNum(last.qty)} ${last.unit}`) : '';
  return `<div class="row-split">${main}<button class="trailing quick" data-action="quick-log" data-key="${esc(item.key)}"
    aria-label="Log ${esc(item.name)} again (${esc(lastText)})">＋</button></div>`;
}

function section(title, body, extra = '') {
  return `<div class="group-title"><span>${esc(title)}</span>${extra}</div><div class="group">${body}</div>`;
}

function recentItems(limit = 12) {
  const seen = new Set();
  const out = [];
  const sorted = state.entries.slice().sort((a, b) => b.ts - a.ts);
  for (const e of sorted) {
    const item = itemFromEntry(e);
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

const customItem = (f) => ({ key: 'custom:' + f.id, customId: f.id, name: f.name, brand: f.brand, source: 'custom', servingName: f.servingName, servingAmount: f.servingAmount, servingUnit: f.servingUnit, n: f.n });

function refreshAdd(p) {
  const box = $('#add-results');
  if (!box || p.closed) return;
  const q = p.query.trim();
  let h = '';
  if (!q) {
    h += `<div class="group"><button class="row" data-action="manual" data-name=""><span class="icon">✏️</span>
      <span class="grow accent">Quick add calories</span><span class="chev"></span></button></div>`;
    if (state.favorites.length) h += section('Favorites', state.favorites.map((f) => foodRow(f)).join(''));
    const recents = recentItems();
    if (recents.length) h += section('Recent', recents.map((r) => foodRow(r, { quick: true })).join(''), '<span class="hint">＋ logs it again</span>');
    if (state.customFoods.length) {
      h += section('My Foods', state.customFoods.slice().sort((a, b) => a.name.localeCompare(b.name)).map((f) => foodRow(customItem(f))).join(''),
        '<button class="link" data-action="my-foods">Manage</button>');
    }
    h += `<p class="footnote">${foods.state.status === 'loaded' ? `Search ${foods.state.foods.length} common foods` : 'Search common foods'}, your foods, and the USDA database of generic and brand-name foods when you’re online.</p>`;
    box.innerHTML = h;
    return;
  }

  h += `<div class="group"><button class="row" data-action="manual" data-name="${esc(q)}"><span class="icon">✏️</span>
    <span class="grow accent">Add “${esc(q)}” with my own calories</span><span class="chev"></span></button></div>`;
  const mine = rankFoods(state.customFoods.map(customItem).concat(state.favorites), q, 20);
  if (mine.length) h += section('My Foods & Favorites', mine.map((i) => foodRow(i)).join(''));

  const fs = foods.state;
  if (fs.status === 'loaded') {
    const builtIn = rankFoods(fs.foods, q, 30);
    h += section('Common foods', builtIn.length ? builtIn.map((i) => foodRow(i)).join('') : '<div class="row"><span class="sub">No matches in the built-in list.</span></div>');
  } else if (fs.status === 'error') {
    h += section('Common foods', `<div class="row col"><span class="sub">${esc(fs.error)} You can still add food with your own calories.</span></div>
      <button class="row" data-action="retry-foods"><span class="grow accent">Try again</span></button>`);
  } else {
    h += section('Common foods', '<div class="row"><div class="spinner"></div><span class="sub">Loading…</span></div>');
  }

  if (state.settings.online) {
    const o = p.online || { status: 'idle' };
    let body = '';
    if (o.status === 'idle') body = '<div class="row"><span class="sub">Type at least 2 letters to search online.</span></div>';
    else if (o.status === 'loading') body = '<div class="row"><div class="spinner"></div><span class="sub">Searching USDA…</span></div>';
    else if (o.status === 'loaded') {
      const list = o.items;
      body = list.length ? list.map((i) => foodRow(i)).join('') : '<div class="row"><span class="sub">No matches in the USDA database.</span></div>';
    } else if (o.status === 'error') {
      body = `<div class="row col"><span class="sub">${esc(o.message)}</span></div>
        <button class="row" data-action="retry-online"><span class="grow accent">Try again</span></button>`;
    }
    h += section('USDA FoodData Central', body);
  }
  box.innerHTML = h;
}

function scheduleOnlineSearch(p) {
  clearTimeout(p.timer);
  if (p.ctrl) p.ctrl.abort();
  p.ctrl = null;
  const q = p.query.trim();
  if (!state.settings.online || q.length < 2) {
    p.online = { status: 'idle' };
    return;
  }
  p.online = { status: 'loading', q };
  p.timer = setTimeout(() => runOnlineSearch(p, q), 450);
}

async function runOnlineSearch(p, q) {
  const ctrl = new AbortController();
  p.ctrl = ctrl;
  let result;
  try {
    const items = await usda.search(q, { apiKey: state.settings.apiKey, signal: ctrl.signal });
    result = { status: 'loaded', q, items };
  } catch (err) {
    result = { status: 'error', q, message: err && err.message ? err.message : 'Search failed.' };
  }
  if (p.ctrl === ctrl) p.ctrl = null;
  // Ignore answers for an old query, a cancelled search, or a closed sheet.
  if (ctrl.signal.aborted || p.closed || p.query.trim() !== q) return;
  p.online = result;
  if (topPage() === p) refreshAdd(p);
}

/* ---------- Portion editor: log a food / edit an entry ---------- */

function newLogPage({ item, date, meal, entry = null }) {
  const ref = normalizeRef(item);
  const last = item.last;
  const unitStart = entry ? entry.unit : last && unitsFor(ref).includes(last.unit) ? last.unit : 'serving';
  const qty = entry ? entry.qty : last ? last.qty : 1;
  return {
    type: 'log',
    item: { ...item, ...ref },
    ref,
    date: entry ? entry.date : date,
    meal: entry ? entry.meal : meal || mealForNow(),
    unit: unitStart,
    qty,
    qtyText: String(qty),
    overrideText: entry ? (entry.kcalOverride == null ? '' : String(entry.kcalOverride)) : last?.kcalOverride != null ? String(last.kcalOverride) : '',
    name: entry ? entry.name : item.name,
    entryId: entry ? entry.id : null,
    legacy: entry ? !!entry.legacy : false,
  };
}

function mealForNow() {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 15) return 'lunch';
  if (h >= 17 && h < 22) return 'dinner';
  return 'snack';
}

function logCalc(p) {
  const qtyError = validateQty(p.qty, p.unit);
  const factor = qtyError ? null : portionFactor(p.ref, p.qty, p.unit);
  const estimate = factor == null ? null : scaleN(p.ref.n, factor);
  const overrideRaw = p.overrideText.trim();
  const override = overrideRaw ? parseNumber(overrideRaw) : null;
  const overrideError = overrideRaw && override == null ? 'Enter calories as a number.' : validateKcal(override);
  let final = null;
  if (estimate && !overrideError) {
    final = { ...estimate };
    if (override != null) final.kcal = override;
  }
  return { qtyError, estimate, override, overrideError, final };
}

const isFavorite = (key) => state.favorites.some((f) => f.key === key);

PAGES.log = {
  render(p) {
    const editing = !!p.entryId;
    const units = unitsFor(p.ref);
    const chips = p.unit === 'serving' ? [['0.25', '¼'], ['0.5', '½'], ['0.75', '¾'], ['1', '1'], ['1.5', '1½'], ['2', '2']]
      : [['25', '25'], ['50', '50'], ['100', '100'], ['150', '150'], ['200', '200'], ['250', '250']];
    const favKey = p.item.key && !String(p.item.key).startsWith('recent:') ? p.item.key : null;
    return `${sheetBar({ left: editing ? 'Cancel' : '‹ Back', leftAction: editing ? 'sheet-close' : 'sheet-back', title: editing ? 'Edit Entry' : 'Log Food', right: editing ? 'Save' : 'Add', rightAction: 'log-save' })}
    <div class="sheet-body">
      <div class="sheet-error" role="alert" hidden></div>
      <div class="group"><div class="row">
        <div class="grow">${editing ? `<input class="field left title" id="log-name" value="${esc(p.name)}" aria-label="Food name">` : `<div class="title">${esc(p.item.name)}</div>`}
          ${p.item.brand ? `<div class="sub">${esc(p.item.brand)}</div>` : ''}
          <div class="sub">${esc(SOURCE_LABEL[p.item.source] || '')}${p.legacy ? ' · logged with an earlier version' : ''}</div>
          ${p.ref.provenance?.quality ? `<div class="sub">${esc(p.ref.provenance.quality)}${p.ref.provenance.dataType ? ' · ' + esc(p.ref.provenance.dataType) : ''}</div>` : ''}
          ${/^\d+$/.test(p.ref.provenance?.fdcId || '') ? `<a class="sub accent" href="https://fdc.nal.usda.gov/food-details/${p.ref.provenance.fdcId}/nutrients" target="_blank" rel="noopener">View USDA source #${p.ref.provenance.fdcId}</a>` : ''}
          ${p.ref.provenance?.gtin ? `<div class="sub">UPC: ${esc(p.ref.provenance.gtin)}</div>` : ''}
        </div>
        ${favKey ? `<button class="icon-btn star ${isFavorite(favKey) ? 'on' : ''}" data-action="toggle-fav" aria-pressed="${isFavorite(favKey)}" aria-label="Favorite">${ICONS.star}</button>` : ''}
      </div></div>

      <div class="group-title"><span>Amount</span></div>
      <div class="group">
        ${units.length > 1 ? `<div class="row">${seg('unit', units.map((u) => [u, u === 'serving' ? 'Servings' : u === 'g' ? 'Grams' : 'Millilitres']), p.unit, { label: 'Measure by' })}</div>` : ''}
        <div class="row">
          <input id="log-qty" class="field left big num" inputmode="decimal" value="${esc(p.qtyText)}" aria-label="Amount" aria-describedby="qty-error" autocomplete="off">
          <span class="value" id="log-unit">${p.unit === 'serving' ? 'serving(s)' : p.unit}</span>
          <div class="stepper"><button data-action="qty-step" data-dir="-1" aria-label="Less">−</button><button data-action="qty-step" data-dir="1" aria-label="More">+</button></div>
        </div>
        <div class="row chips" id="qty-chips">${chips.map(([v, t]) => `<button class="chip" data-action="qty-set" data-value="${v}">${t}</button>`).join('')}</div>
        <div class="row" id="serving-row" ${p.unit === 'serving' ? '' : 'hidden'}><span class="grow">1 serving</span><span class="value wrap">${esc(servingLabel(p.ref))}</span></div>
      </div>
      <p class="field-error" id="qty-error" hidden></p>
      ${p.legacy ? '<p class="footnote">This entry was logged before portions were stored, so its amount is “1 × what you logged”. Changing the amount scales the original totals.</p>' : ''}

      <div class="group-title"><span>Calories</span></div>
      <div class="group">
        <div class="row"><span class="grow">Estimated</span><b class="num" id="log-est">—</b></div>
        <div class="row"><label class="grow" for="log-override">My calories <span class="sub">(optional)</span></label>
          <input id="log-override" class="field num" inputmode="decimal" value="${esc(p.overrideText)}" placeholder="—" aria-describedby="override-note"><span class="unit">kcal</span></div>
      </div>
      <p class="footnote" id="override-note">Leave blank to use the estimate. If you enter a number, it’s logged instead (other nutrients are still estimated) and stays fixed if you change the amount.</p>
      <p class="field-error" id="override-error" hidden></p>

      <div class="group-title"><span>Nutrition for this amount</span></div>
      <div class="group" id="log-nutrients"></div>

      <div class="group-title"><span>Meal & date</span></div>
      <div class="group">
        <div class="row">${seg('meal', MEALS.map((m) => [m.id, m.title]), p.meal, { label: 'Meal' })}</div>
        <div class="row"><label class="grow" for="log-date">Date</label><input type="date" class="field" id="log-date" value="${p.date}"></div>
      </div>
      ${editing ? `<div class="group" style="margin-top:20px">
        <button class="row center" data-action="entry-duplicate"><span class="accent">Duplicate entry</span></button>
        <button class="row center" data-action="entry-delete"><span class="danger">Delete entry</span></button></div>` : ''}
    </div>
    <div class="sheet-footer"><button class="btn block" id="sheet-primary" data-action="log-save">${editing ? 'Save changes' : 'Add'}</button></div>`;
  },
  mount(p, el) {
    const qty = $('#log-qty', el);
    qty.addEventListener('input', () => {
      p.qtyText = qty.value;
      p.qty = parseQuantity(qty.value);
      PAGES.log.validate(p);
    });
    $('#log-override', el).addEventListener('input', (e) => {
      p.overrideText = e.target.value;
      PAGES.log.validate(p);
    });
    $('#log-date', el).addEventListener('change', (e) => {
      if (isDayKey(e.target.value)) p.date = e.target.value;
    });
    const name = $('#log-name', el);
    if (name) name.addEventListener('input', () => {
      p.name = name.value;
      PAGES.log.validate(p);
    });
  },
  validate(p) {
    const est = $('#log-est');
    if (!est) return;
    const c = logCalc(p);
    est.textContent = c.estimate ? `${fmtKcal(c.estimate.kcal)} kcal` : '—';
    est.classList.toggle('struck', c.override != null && !c.overrideError);
    $('#log-nutrients').innerHTML = c.final ? nutrientRows(c.final) : '<div class="row"><span class="sub">Enter an amount to see nutrition.</span></div>';
    const qe = $('#qty-error');
    qe.hidden = !c.qtyError;
    qe.textContent = c.qtyError || '';
    const oe = $('#override-error');
    oe.hidden = !c.overrideError;
    oe.textContent = c.overrideError || '';
    const nameOk = !p.entryId || p.name.trim();
    const ok = !!c.final && nameOk;
    const editing = !!p.entryId;
    for (const id of ['sheet-primary', 'sheet-primary-top']) {
      const b = document.getElementById(id);
      if (b && !b.dataset.busy) b.disabled = !ok;
    }
    const big = $('#sheet-primary');
    if (big && c.final) big.textContent = `${editing ? 'Save' : 'Add'} · ${fmtKcal(c.final.kcal)} kcal`;
  },
};

/* ---------- Quick add / manual food ---------- */

PAGES.manual = {
  render(p) {
    return `${sheetBar({ left: '‹ Back', leftAction: 'sheet-back', title: 'Quick Add', right: 'Add', rightAction: 'manual-save' })}
    <div class="sheet-body">
      <div class="sheet-error" role="alert" hidden></div>
      <div class="group-title"><span>Calories</span></div>
      <div class="group"><div class="row"><label class="grow" for="m-kcal">Calories</label>
        <input class="field num big-ish" id="m-kcal" inputmode="decimal" placeholder="Required" value="${esc(p.kcalText)}"><span class="unit">kcal</span></div></div>
      <p class="field-error" id="m-error" hidden></p>
      <div class="group-title"><span>Food (optional)</span></div>
      <div class="group">
        <div class="row"><input class="field left" id="m-name" value="${esc(p.name)}" placeholder="Name, e.g. Grandma’s lasagna" aria-label="Name"></div>
        <div class="row"><input class="field left" id="m-serving" value="${esc(p.serving)}" placeholder="Serving, e.g. 1 bowl" aria-label="Serving"></div>
      </div>
      <div class="group-title"><span>Other nutrition (optional)</span></div>
      <div class="group">${NUTRIENTS.map((f) => `<div class="row"><label class="grow ${f.sub ? 'indent' : ''}" for="m-${f.k}">${f.name}</label>
        <input class="field num" id="m-${f.k}" data-k="${f.k}" inputmode="decimal" placeholder="—" value="${esc(p.nutrients[f.k] || '')}"><span class="unit">${f.unit}</span></div>`).join('')}</div>
      <p class="footnote">Blank means unknown, not zero.</p>
      <div class="group-title"><span>Meal & date</span></div>
      <div class="group">
        <div class="row">${seg('meal', MEALS.map((m) => [m.id, m.title]), p.meal, { label: 'Meal' })}</div>
        <div class="row"><label class="grow" for="m-date">Date</label><input type="date" class="field" id="m-date" value="${p.date}"></div>
        <label class="row" id="m-save-row"><span class="grow">Also save to My Foods</span><input type="checkbox" class="switch" id="m-save" ${p.saveFood ? 'checked' : ''}></label>
      </div>
    </div>
    <div class="sheet-footer"><button class="btn block" id="sheet-primary" data-action="manual-save">Add</button></div>`;
  },
  mount(p, el) {
    el.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'm-kcal') p.kcalText = t.value;
      else if (t.id === 'm-name') p.name = t.value;
      else if (t.id === 'm-serving') p.serving = t.value;
      else if (t.dataset.k) p.nutrients[t.dataset.k] = t.value;
      PAGES.manual.validate(p);
    });
    el.addEventListener('change', (e) => {
      if (e.target.id === 'm-date' && isDayKey(e.target.value)) p.date = e.target.value;
      if (e.target.id === 'm-save') p.saveFood = e.target.checked;
    });
    if (!p.kcalText) $('#m-kcal', el).focus({ preventScroll: true });
  },
  validate(p) {
    const r = manualNutrients(p);
    const err = $('#m-error');
    if (err) {
      err.hidden = !r.error || !p.kcalText.trim();
      err.textContent = r.error || '';
    }
    const saveRow = $('#m-save-row');
    if (saveRow) saveRow.hidden = !p.name.trim();
    for (const id of ['sheet-primary', 'sheet-primary-top']) {
      const b = document.getElementById(id);
      if (b && !b.dataset.busy) b.disabled = !!r.error;
    }
    const big = $('#sheet-primary');
    if (big) big.textContent = r.n ? `Add · ${fmtKcal(r.n.kcal)} kcal` : 'Add';
  },
};

function manualNutrients(p) {
  const kcal = parseNumber(p.kcalText);
  const kcalError = p.kcalText.trim() && kcal == null ? 'Enter calories as a number.' : validateKcal(kcal, { required: true });
  if (kcalError) return { error: kcalError };
  const n = { kcal };
  for (const f of NUTRIENTS) {
    const raw = (p.nutrients[f.k] || '').trim();
    if (!raw) continue;
    const v = parseNumber(raw);
    if (v == null || v < 0 || v > LIMITS.nutrient) return { error: `Check the value for ${f.name.toLowerCase()}.` };
    n[f.k] = v;
  }
  return { n };
}

/* ---------- My Foods ---------- */

PAGES.myFoods = {
  render() {
    const list = state.customFoods.slice().sort((a, b) => a.name.localeCompare(b.name));
    return `${sheetBar({ left: sheet.pages.length > 1 ? '‹ Back' : 'Done', leftAction: sheet.pages.length > 1 ? 'sheet-back' : 'sheet-close', title: 'My Foods', right: 'New', rightAction: 'food-new' })}
    <div class="sheet-body">
      ${list.length ? `<div class="group">${list.map((f) => `<button class="row" data-action="food-edit" data-id="${esc(f.id)}">
        <div class="grow"><div class="name">${esc(f.name)}</div><div class="sub one">${esc([f.brand, servingLabel(f)].filter(Boolean).join(' · '))}</div></div>
        <span class="value num">${fmtKcal(f.n.kcal)} kcal</span><span class="chev"></span></button>`).join('')}</div>
        <p class="footnote">Editing or deleting a food here never changes entries you already logged.</p>`
        : '<div class="card empty"><p>No saved foods yet. Tap New to create one, or turn on “Also save to My Foods” when you quick add.</p></div>'}
    </div>`;
  },
};

PAGES.foodEdit = {
  render(p) {
    const f = p.draft;
    return `${sheetBar({ left: '‹ Back', leftAction: 'sheet-back', title: p.foodId ? 'Edit Food' : 'New Food', right: 'Save', rightAction: 'food-save' })}
    <div class="sheet-body">
      <div class="sheet-error" role="alert" hidden></div>
      <div class="group-title"><span>Food</span></div>
      <div class="group">
        <div class="row"><input class="field left" data-f="name" value="${esc(f.name)}" placeholder="Name (required)" aria-label="Name"></div>
        <div class="row"><input class="field left" data-f="brand" value="${esc(f.brand)}" placeholder="Brand (optional)" aria-label="Brand"></div>
        <div class="row"><input class="field left" data-f="servingName" value="${esc(f.servingName)}" placeholder="Serving, e.g. 1 bar" aria-label="Serving name"></div>
        <div class="row"><label class="grow" for="fe-amount">Serving size <span class="sub">(optional)</span></label>
          <input class="field num" id="fe-amount" data-f="servingAmount" inputmode="decimal" value="${esc(f.servingAmount)}" placeholder="—" style="max-width:70px">
          <div style="width:110px">${seg('servingUnit', [['g', 'g'], ['ml', 'ml']], f.servingUnit, { label: 'Serving unit' })}</div></div>
      </div>
      <p class="footnote">Add the serving size to log this food by grams or millilitres too.</p>
      <div class="group-title"><span>Nutrition per serving</span></div>
      <div class="group">
        <div class="row"><label class="grow" for="fe-kcal">Calories</label><input class="field num" id="fe-kcal" data-n="kcal" inputmode="decimal" value="${esc(f.n.kcal)}" placeholder="Required"><span class="unit">kcal</span></div>
        ${NUTRIENTS.map((x) => `<div class="row"><label class="grow ${x.sub ? 'indent' : ''}" for="fe-${x.k}">${x.name}</label>
          <input class="field num" id="fe-${x.k}" data-n="${x.k}" inputmode="decimal" value="${esc(f.n[x.k] ?? '')}" placeholder="—"><span class="unit">${x.unit}</span></div>`).join('')}
      </div>
      <p class="field-error" id="fe-error" hidden></p>
      ${p.foodId ? `<div class="group" style="margin-top:20px">
        <button class="row center" data-action="food-log"><span class="accent">Log this food</span></button>
        <button class="row center" data-action="food-duplicate"><span class="accent">Duplicate</span></button>
        <button class="row center" data-action="food-delete"><span class="danger">Delete from My Foods</span></button></div>` : ''}
    </div>
    <div class="sheet-footer"><button class="btn block" id="sheet-primary" data-action="food-save">Save</button></div>`;
  },
  mount(p, el) {
    el.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.f) p.draft[t.dataset.f] = t.value;
      if (t.dataset.n) p.draft.n[t.dataset.n] = t.value;
      PAGES.foodEdit.validate(p);
    });
  },
  validate(p) {
    const r = foodFromDraft(p.draft);
    const err = $('#fe-error');
    if (err) {
      err.hidden = !r.error || !p.touched;
      err.textContent = r.error || '';
    }
    p.touched = true;
    for (const id of ['sheet-primary', 'sheet-primary-top']) {
      const b = document.getElementById(id);
      if (b && !b.dataset.busy) b.disabled = !!r.error;
    }
  },
};

function draftFromFood(f) {
  const n = {};
  for (const k of ['kcal', ...NUTRIENTS.map((x) => x.k)]) n[k] = f && f.n && f.n[k] != null ? String(f.n[k]) : '';
  return {
    name: f ? f.name : '', brand: f && f.brand ? f.brand : '', servingName: f ? f.servingName : '1 serving',
    servingAmount: f && f.servingAmount ? String(f.servingAmount) : '', servingUnit: f && f.servingUnit ? f.servingUnit : 'g', n,
  };
}

function foodFromDraft(d) {
  const name = d.name.trim();
  if (!name) return { error: 'Enter a name.' };
  const raw = {};
  for (const [k, v] of Object.entries(d.n)) {
    if (!String(v).trim()) continue;
    const num = parseNumber(v);
    if (num == null || num < 0) return { error: `Check the value for ${k === 'kcal' ? 'calories' : (NUTRIENTS.find((x) => x.k === k) || {}).name}.` };
    raw[k] = num;
  }
  if (raw.kcal == null) return { error: 'Enter the calories per serving.' };
  const kcalErr = validateKcal(raw.kcal);
  if (kcalErr) return { error: kcalErr };
  let servingAmount = null;
  if (String(d.servingAmount).trim()) {
    servingAmount = parseNumber(d.servingAmount);
    if (!(servingAmount > 0 && servingAmount < LIMITS.mass)) return { error: 'Check the serving size.' };
  }
  return {
    food: {
      name, brand: d.brand.trim() || null, servingName: d.servingName.trim() || '1 serving',
      servingAmount, servingUnit: servingAmount ? d.servingUnit : null, n: cleanNutrients(raw),
    },
  };
}

/* ---------- Weight ---------- */

PAGES.weight = {
  render(p) {
    const existing = state.weights[p.date];
    return `${sheetBar({ title: existing ? 'Weight' : 'Log Weight', right: 'Save', rightAction: 'weight-save' })}
    <div class="sheet-body">
      <div class="sheet-error" role="alert" hidden></div>
      <div class="group">
        <div class="row"><label class="grow" for="w-date">Date</label>
          ${p.allowDate ? `<input type="date" class="field" id="w-date" value="${p.date}" max="${dayKey()}">` : `<span class="value">${esc(dayTitle(p.date))}</span>`}</div>
        <div class="row"><input class="field left big num" id="w-value" inputmode="decimal" placeholder="0.0" value="${esc(p.text)}" aria-label="Weight in ${unit()}">
          <span class="value">${unit()}</span></div>
      </div>
      <p class="footnote" id="w-hint"></p>
      <p class="field-error" id="w-error" hidden></p>
      <div class="group" style="margin-top:20px" id="w-delete-group" ${existing ? '' : 'hidden'}>
        <button class="row center" data-action="weight-delete"><span class="danger">Delete this weigh-in</span></button></div>
    </div>
    <div class="sheet-footer"><button class="btn block" id="sheet-primary" data-action="weight-save">Save</button></div>`;
  },
  mount(p, el) {
    const input = $('#w-value', el);
    input.addEventListener('input', () => {
      p.text = input.value;
      PAGES.weight.validate(p);
    });
    const date = $('#w-date', el);
    if (date) {
      date.addEventListener('change', () => {
        if (!isDayKey(date.value)) return;
        p.date = date.value > dayKey() ? dayKey() : date.value;
        // Keep what the user typed; only fill in if the field is empty.
        if (!p.text.trim() && state.weights[p.date]) {
          p.text = plainNumber(fromKg(state.weights[p.date]), 1);
          input.value = p.text;
        }
        $('#w-delete-group', el).hidden = !state.weights[p.date];
        PAGES.weight.validate(p);
      });
    }
    if (!p.text) input.focus({ preventScroll: true });
  },
  validate(p) {
    const v = parseNumber(p.text);
    const max = unit() === 'lb' ? 1500 : 700;
    const error = !p.text.trim() ? 'Enter your weight.' : v == null || v <= 0 || v >= max ? `Enter a weight between 1 and ${max} ${unit()}.` : null;
    const e = $('#w-error');
    if (e) {
      e.hidden = !error || !p.text.trim();
      e.textContent = error || '';
    }
    const hint = $('#w-hint');
    const existing = state.weights[p.date];
    if (hint) {
      hint.textContent = existing
        ? `Already logged for ${dayTitle(p.date)}: ${fmtNum(fromKg(existing))} ${unit()}. Saving replaces it.`
        : 'One weigh-in per day.';
    }
    for (const id of ['sheet-primary', 'sheet-primary-top']) {
      const b = document.getElementById(id);
      if (b && !b.dataset.busy) b.disabled = !!error;
    }
  },
};

/* ---------- Restore preview & snapshots ---------- */

PAGES.restore = {
  render(p) {
    const i = p.info;
    const cur = summarize(state);
    const range = i.firstDate ? `${shortDate(i.firstDate)} – ${shortDate(i.lastDate)}` : 'no food entries';
    return `${sheetBar({ title: p.title || 'Restore Backup' })}
    <div class="sheet-body">
      <div class="sheet-error" role="alert" hidden></div>
      <div class="group-title"><span>${esc(p.sourceLabel)}</span></div>
      <div class="group">
        ${i.exportedAt ? `<div class="row"><span class="grow">Created</span><span class="value">${esc(new Date(i.exportedAt).toLocaleString())}</span></div>` : ''}
        <div class="row"><span class="grow">Food entries</span><span class="value num">${fmtNum(i.entries, 0)}</span></div>
        <div class="row"><span class="grow">Dates</span><span class="value">${esc(range)}</span></div>
        <div class="row"><span class="grow">Weigh-ins</span><span class="value num">${fmtNum(i.weights, 0)}</span></div>
        <div class="row"><span class="grow">My Foods</span><span class="value num">${fmtNum(i.customFoods, 0)}</span></div>
      </div>
      <div class="group-title"><span>On this iPhone now</span></div>
      <div class="group">
        <div class="row"><span class="grow">Food entries</span><span class="value num">${fmtNum(cur.entries, 0)}</span></div>
        <div class="row"><span class="grow">Weigh-ins</span><span class="value num">${fmtNum(cur.weights, 0)}</span></div>
      </div>
      <p class="footnote">Restoring <b>replaces everything</b> on this iPhone with this ${esc(p.noun || 'backup')}. A recovery snapshot of your current data is kept first.</p>
      <div class="group" style="margin-top:16px"><button class="row center" id="sheet-primary" data-action="restore-confirm"><span class="danger">Replace all data</span></button></div>
    </div>`;
  },
};

PAGES.snapshots = {
  render(p) {
    return `${sheetBar({ title: 'Recovery Snapshots', left: 'Done' })}
    <div class="sheet-body">
      <p class="footnote" style="margin-top:6px">FoodTally keeps a copy of your data once a day and before restores or erasing. Tap one to see it and restore it.</p>
      ${p.list.length ? `<div class="group">${p.list.map((s) => `<button class="row" data-action="snapshot-open" data-index="${s.index}">
        <div class="grow"><div>${esc(new Date(s.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</div>
          <div class="sub">${esc(s.reason)} · ${fmtNum(s.entries || 0, 0)} entries</div></div><span class="chev"></span></button>`).join('')}</div>`
        : '<div class="card empty"><p>No snapshots yet. The first one is made tomorrow, or before any restore.</p></div>'}
    </div>`;
  },
};

/* ============================ Actions ============================ */

const actions = {
  tab(el) {
    const tab = el.dataset.tab;
    if (tab === 'diary' && ui.tab === 'diary') ui.date = dayKey();
    ui.tab = tab;
    render();
    window.scrollTo(0, 0);
  },
  'day-step'(el) {
    ui.date = addDays(ui.date, Number(el.dataset.dir));
    render();
  },
  'go-today'() {
    ui.date = dayKey();
    render();
  },
  'month-step'(el) {
    ui.historyMonth = addMonths(ui.historyMonth, Number(el.dataset.dir));
    render();
  },
  'open-day'(el) {
    ui.date = el.dataset.date;
    ui.tab = 'diary';
    render();
    window.scrollTo(0, 0);
  },
  range(el) {
    ui[el.dataset.group] = el.dataset.value;
    render();
  },
  'dismiss-install'() {
    saveSetting((s) => {
      s.settings.hideInstallHint = true;
    });
  },
  'enable-weight'() {
    saveSetting((s) => {
      s.settings.trackWeight = true;
    });
  },
  'set-unit'(el) {
    saveSetting((s) => {
      s.settings.unit = el.dataset.value === 'kg' ? 'kg' : 'lb';
    });
  },

  'add-food'(el) {
    openSheet({ type: 'add', date: ui.date, meal: el.dataset.meal || '', query: '', online: { status: 'idle' }, focus: true });
  },
  'edit-entry'(el) {
    const e = state.entries.find((x) => x.id === el.dataset.id);
    if (!e) return;
    const item = { key: e.foodKey, name: e.name, brand: e.brand, source: e.source, ...e.ref };
    openSheet(newLogPage({ item, entry: e }));
  },
  weight(el) {
    const date = el.dataset.date || dayKey();
    const kg = state.weights[date];
    openSheet({ type: 'weight', date, allowDate: el.dataset.allowdate === '1', text: kg ? plainNumber(fromKg(kg), 1) : '' });
  },
  'my-foods'() {
    if (sheet.pages.length) pushPage({ type: 'myFoods' });
    else openSheet({ type: 'myFoods' });
  },

  /* sheets */
  'sheet-close'() {
    closeSheet();
  },
  'sheet-back'() {
    goBack();
  },
  seg(el) {
    const p = topPage();
    if (!p) return;
    const { group, value } = el.dataset;
    el.parentElement.querySelectorAll('button').forEach((b) => {
      const on = b === el;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    if (group === 'meal') p.meal = value;
    if (group === 'servingUnit' && p.draft) p.draft.servingUnit = value;
    if (group === 'unit' && p.type === 'log' && value !== p.unit) {
      const converted = p.qty != null ? convertQty(p.ref, p.qty, p.unit, value) : null;
      p.unit = value;
      if (converted != null) {
        p.qty = converted; // full precision kept internally
        p.qtyText = String(converted);
      }
      renderSheetPage();
    }
  },
  'clear-search'() {
    const input = $('#food-search');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    input.focus();
  },
  'retry-online'() {
    const p = topPage();
    scheduleOnlineSearch(p);
    clearTimeout(p.timer);
    runOnlineSearch(p, p.query.trim());
    refreshAdd(p);
  },
  'retry-foods'() {
    foods.load({ retry: true });
    refreshAddIfOpen();
  },
  'pick-food'(el) {
    const item = itemRegistry.get(el.dataset.key);
    const p = topPage();
    if (!item || !p) return;
    pushPage(newLogPage({ item, date: p.date || ui.date, meal: p.meal }));
  },
  async 'quick-log'(el) {
    const item = itemRegistry.get(el.dataset.key);
    const p = topPage();
    if (!item || !p || !item.last) return;
    const entry = makeEntry({ item, qty: item.last.qty, unit: item.last.unit, kcalOverride: item.last.kcalOverride, meal: p.meal || mealForNow(), date: p.date, ts: tsFor(p.date) });
    const ok = await guardedSave(el, () => commit((s) => s.entries.push(entry)));
    if (ok) {
      toast(`Added ${item.name} · ${fmtKcal(entryNutrients(entry).kcal)} kcal`, { actionLabel: 'Undo', onAction: () => undoAdd([entry.id]) });
      refreshAdd(p);
    }
  },
  manual(el) {
    const p = topPage();
    pushPage({ type: 'manual', date: p.date, meal: p.meal || mealForNow(), name: el.dataset.name || '', serving: '1 serving', kcalText: '', nutrients: {}, saveFood: true });
  },
  'qty-step'(el) {
    const p = topPage();
    const dir = Number(el.dataset.dir);
    const step = p.unit === 'serving' ? 0.5 : 10;
    const cur = p.qty != null && Number.isFinite(p.qty) ? p.qty : 0;
    let next = Math.round((cur + dir * step) / step) * step;
    if (next <= 0) next = p.unit === 'serving' ? 0.25 : 5;
    setQty(p, next);
  },
  'qty-set'(el) {
    setQty(topPage(), Number(el.dataset.value));
  },
  'toggle-fav'(el) {
    const p = topPage();
    const item = p.item;
    const on = isFavorite(item.key);
    guardedSave(el, async () => {
      await commit((s) => {
        if (on) s.favorites = s.favorites.filter((f) => f.key !== item.key);
        else s.favorites.unshift({ key: item.key, source: item.source, name: item.name, brand: item.brand || null, ...normalizeRef(item) });
      });
      el.classList.toggle('on', !on);
      el.setAttribute('aria-pressed', String(!on));
      toast(on ? 'Removed from Favorites' : 'Added to Favorites');
    });
  },
  async 'log-save'(el) {
    const p = topPage();
    const c = logCalc(p);
    if (!c.final) return;
    const editing = !!p.entryId;
    if (editing) {
      const ok = await guardedSave(el, () => commit((s) => {
        const e = s.entries.find((x) => x.id === p.entryId);
        if (!e) throw new Error('This entry no longer exists.');
        const dateChanged = e.date !== p.date;
        Object.assign(e, { name: p.name.trim() || e.name, qty: p.qty, unit: p.unit, kcalOverride: c.override, meal: p.meal, date: p.date });
        if (dateChanged) e.ts = tsFor(p.date);
      }));
      if (ok) {
        closeSheet();
        toast('Saved');
      }
      return;
    }
    const entry = makeEntry({ item: p.item, qty: p.qty, unit: p.unit, kcalOverride: c.override, meal: p.meal, date: p.date, ts: tsFor(p.date) });
    const ok = await guardedSave(el, () => commit((s) => s.entries.push(entry)));
    if (ok) {
      closeSheet();
      if (p.date !== ui.date) ui.date = p.date;
      render();
      toast(`Added ${fmtKcal(entryNutrients(entry).kcal)} kcal to ${mealTitle(entry.meal)}`, { actionLabel: 'Undo', onAction: () => undoAdd([entry.id]) });
    }
  },
  async 'entry-delete'(el) {
    const p = topPage();
    const entry = state.entries.find((x) => x.id === p.entryId);
    if (!entry) return closeSheet();
    const ok = await guardedSave(el, () => commit((s) => {
      s.entries = s.entries.filter((x) => x.id !== entry.id);
    }));
    if (ok) {
      closeSheet();
      toast(`Deleted ${entry.name}`, { actionLabel: 'Undo', onAction: () => undoDelete([entry]) });
    }
  },
  async 'entry-duplicate'(el) {
    const p = topPage();
    const entry = state.entries.find((x) => x.id === p.entryId);
    if (!entry) return;
    const copy = { ...deepClone(entry), id: uid(), ts: Date.now() };
    const ok = await guardedSave(el, () => commit((s) => s.entries.push(copy)));
    if (ok) {
      closeSheet();
      toast(`Duplicated ${entry.name}`, { actionLabel: 'Undo', onAction: () => undoAdd([copy.id]) });
    }
  },
  async 'copy-meal'(el) {
    const meal = el.dataset.meal;
    const from = addDays(ui.date, -1);
    const copies = state.entries.filter((e) => e.date === from && e.meal === meal)
      .map((e, i) => ({ ...deepClone(e), id: uid(), date: ui.date, ts: tsFor(ui.date) + i, legacy: e.legacy || undefined }));
    if (!copies.length) return;
    const ok = await guardedSave(el, () => commit((s) => s.entries.push(...copies)));
    if (ok) {
      render();
      toast(`Copied ${copies.length} item${copies.length === 1 ? '' : 's'}`, { actionLabel: 'Undo', onAction: () => undoAdd(copies.map((c) => c.id)) });
    }
  },
  async 'manual-save'(el) {
    const p = topPage();
    const r = manualNutrients(p);
    if (r.error) return;
    const name = p.name.trim();
    const item = { key: null, name: name || 'Quick add', source: 'custom', servingName: p.serving.trim() || '1 serving', n: r.n };
    const entry = makeEntry({ item, qty: 1, unit: 'serving', meal: p.meal, date: p.date, ts: tsFor(p.date) });
    const food = name && p.saveFood ? { id: uid(), name, brand: null, servingName: item.servingName, servingAmount: null, servingUnit: null, n: r.n, createdAt: Date.now(), updatedAt: Date.now() } : null;
    if (food) entry.foodKey = 'custom:' + food.id;
    const ok = await guardedSave(el, () => commit((s) => {
      s.entries.push(entry);
      if (food) s.customFoods.push(food); // always a new food: never overwrites one with the same name
    }));
    if (ok) {
      closeSheet();
      if (p.date !== ui.date) ui.date = p.date;
      render();
      toast(`Added ${fmtKcal(r.n.kcal)} kcal`, { actionLabel: 'Undo', onAction: () => undoAdd([entry.id]) });
    }
  },
  'food-new'() {
    pushPage({ type: 'foodEdit', foodId: null, draft: draftFromFood(null) });
  },
  'food-edit'(el) {
    const f = state.customFoods.find((x) => x.id === el.dataset.id);
    if (f) pushPage({ type: 'foodEdit', foodId: f.id, draft: draftFromFood(f) });
  },
  async 'food-save'(el) {
    const p = topPage();
    const r = foodFromDraft(p.draft);
    if (r.error) return showError(r.error);
    const now = Date.now();
    const ok = await guardedSave(el, () => commit((s) => {
      if (p.foodId) {
        const f = s.customFoods.find((x) => x.id === p.foodId);
        if (!f) throw new Error('This food no longer exists.');
        Object.assign(f, r.food, { updatedAt: now });
      } else {
        s.customFoods.push({ id: uid(), ...r.food, createdAt: now, updatedAt: now });
      }
    }));
    if (ok) {
      toast('Food saved');
      goBack();
    }
  },
  async 'food-duplicate'(el) {
    const p = topPage();
    const f = state.customFoods.find((x) => x.id === p.foodId);
    if (!f) return;
    const copy = { ...deepClone(f), id: uid(), name: `${f.name} (copy)`, createdAt: Date.now(), updatedAt: Date.now() };
    const ok = await guardedSave(el, () => commit((s) => s.customFoods.push(copy)));
    if (ok) {
      toast('Duplicated');
      goBack();
    }
  },
  async 'food-delete'(el) {
    const p = topPage();
    const f = state.customFoods.find((x) => x.id === p.foodId);
    if (!f || !confirm(`Delete “${f.name}” from My Foods? Entries you already logged are kept.`)) return;
    const ok = await guardedSave(el, () => commit((s) => {
      s.customFoods = s.customFoods.filter((x) => x.id !== f.id);
      s.favorites = s.favorites.filter((x) => x.key !== 'custom:' + f.id);
    }));
    if (ok) {
      toast('Deleted', { actionLabel: 'Undo', onAction: () => guardedSave(null, () => commit((s) => s.customFoods.push(f))).then(() => render()) });
      goBack();
    }
  },
  'food-log'() {
    const p = topPage();
    const f = state.customFoods.find((x) => x.id === p.foodId);
    if (f) pushPage(newLogPage({ item: customItem(f), date: ui.date, meal: mealForNow() }));
  },
  async 'weight-save'(el) {
    const p = topPage();
    const v = parseNumber(p.text);
    if (!(v > 0)) return;
    const ok = await guardedSave(el, () => commit((s) => {
      s.weights[p.date] = toKg(v);
    }));
    if (ok) {
      closeSheet();
      toast('Weight saved');
    }
  },
  async 'weight-delete'(el) {
    const p = topPage();
    const kg = state.weights[p.date];
    if (kg == null) return;
    const ok = await guardedSave(el, () => commit((s) => {
      delete s.weights[p.date];
    }));
    if (ok) {
      closeSheet();
      toast('Weigh-in deleted', { actionLabel: 'Undo', onAction: () => guardedSave(null, () => commit((s) => { s.weights[p.date] = kg; })).then(() => render()) });
    }
  },

  /* data */
  export(el) {
    const kind = el.dataset.kind;
    if (kind === 'food') shareFile(`FoodTally-food-log-${dayKey()}.csv`, foodLogCsv(state), 'text/csv');
    else if (kind === 'weights') shareFile(`FoodTally-weights-${dayKey()}.csv`, weightsCsv(state), 'text/csv');
    else shareFile(`FoodTally-daily-totals-${dayKey()}.csv`, dailyTotalsCsv(state), 'text/csv');
  },
  async backup(el) {
    const shared = await shareFile(`FoodTally-backup-${dayKey()}.json`, makeBackup(state, BUILD), 'application/json');
    if (shared) {
      await guardedSave(el, () => commit((s) => {
        s.meta.lastBackupAt = Date.now();
      }));
      render();
    }
  },
  restore() {
    $('#restore-input').click();
  },
  async 'restore-confirm'(el) {
    const p = topPage();
    const next = deepClone(p.state);
    next.meta.lastBackupAt = state.meta.lastBackupAt;
    const ok = await guardedSave(el, async () => {
      await store.commit(next, { snapshotReason: p.snapshotReason || 'Before restore' });
      state = next;
    });
    if (ok) {
      closeSheet();
      toast(p.doneMessage || 'Backup restored');
    }
  },
  async snapshots() {
    const list = await store.listSnapshots().catch(() => []);
    openSheet({ type: 'snapshots', list });
  },
  async 'snapshot-open'(el) {
    try {
      const snap = await store.getSnapshot(Number(el.dataset.index));
      pushPage({
        type: 'restore', state: snap, info: summarize(snap), title: 'Restore Snapshot', sourceLabel: 'Snapshot', noun: 'snapshot',
        snapshotReason: 'Before restoring a snapshot', doneMessage: 'Snapshot restored',
      });
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  },
  async erase(el) {
    if (!confirm('Erase all food entries, weigh-ins, goals and My Foods from this iPhone? A recovery snapshot is kept, but this can’t be undone from the diary.')) return;
    const fresh = defaultState();
    fresh.settings = { ...state.settings };
    const ok = await guardedSave(el, async () => {
      await store.commit(fresh, { snapshotReason: 'Before erase' });
      state = fresh;
    });
    if (ok) {
      render();
      toast('All data erased');
    }
  },
  'apply-update'() {
    applyUpdate();
  },
  async 'check-update'() {
    const found = await checkForUpdate();
    if (!found) toast(navigator.onLine === false ? 'You’re offline' : 'You have the latest version');
  },
};

function setQty(p, value) {
  p.qty = value;
  p.qtyText = String(value);
  const input = $('#log-qty');
  if (input) input.value = p.qtyText;
  PAGES.log.validate(p);
}

/** Timestamp for ordering an entry within its diary day. */
function tsFor(date) {
  return date === dayKey() ? Date.now() : parseDay(date).getTime() + 12 * 3600 * 1000 + (Date.now() % 1000);
}

async function undoAdd(ids) {
  const ok = await guardedSave(null, () => commit((s) => {
    s.entries = s.entries.filter((e) => !ids.includes(e.id));
  }));
  if (ok) {
    render();
    refreshAddIfOpen();
    toast('Undone');
  }
}

async function undoDelete(entries) {
  const ok = await guardedSave(null, () => commit((s) => {
    const have = new Set(s.entries.map((e) => e.id));
    s.entries.push(...entries.filter((e) => !have.has(e.id)));
  }));
  if (ok) {
    render();
    toast('Restored');
  }
}

async function saveSetting(mutate) {
  const ok = await guardedSave(null, () => commit(mutate));
  render(); // on failure this shows the real (unchanged) value again
  return ok;
}

/* ============================ Files ============================ */

/** Shares a file (iOS share sheet) or downloads it. Resolves true if it was handed over. */
async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return true;
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

$('#restore-input').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const { state: parsed, info } = parseBackup(await file.text());
    const page = { type: 'restore', state: parsed, info, sourceLabel: `Backup file: ${file.name}`, noun: 'backup' };
    if (state) openSheet(page);
    else await restoreDuringRecovery(parsed);
  } catch (err) {
    toast(err instanceof DataError ? err.message : 'That file couldn’t be read.', { tone: 'error', duration: 5000 });
  }
});

/* ============================ Settings inputs ============================ */

$('#screen').addEventListener('change', (e) => {
  const t = e.target;
  if (!state) return;
  if (t.dataset.setting) {
    const key = t.dataset.setting;
    saveSetting((s) => {
      s.settings[key] = t.checked;
    });
  } else if (t.dataset.goal) {
    const k = t.dataset.goal;
    const raw = t.value.trim();
    const v = raw ? parseNumber(raw) : null;
    if (k === 'kcal' && !(v >= 500 && v <= 10000)) {
      toast('Enter a calorie goal between 500 and 10,000.', { tone: 'error' });
      return render();
    }
    if (k !== 'kcal' && raw && !(v > 0 && v < 2000)) {
      toast('Enter a target in grams, or leave it blank to turn it off.', { tone: 'error' });
      return render();
    }
    saveSetting((s) => {
      s.goals = setGoalFrom(s.goals, dayKey(), { [k]: v == null ? null : Math.round(v) });
    }).then((ok) => ok && toast('Goal saved'));
  } else if (t.id === 'goal-weight') {
    const raw = t.value.trim();
    const v = raw ? parseNumber(raw) : null;
    if (raw && !(v > 0 && v < (unit() === 'lb' ? 1500 : 700))) {
      toast('Check the goal weight.', { tone: 'error' });
      return render();
    }
    saveSetting((s) => {
      s.goalWeightKg = v == null ? null : toKg(v);
    });
  } else if (t.id === 'api-key') {
    const key = t.value.trim();
    usda.clearCache();
    saveSetting((s) => {
      s.settings.apiKey = key;
    }).then((ok) => ok && toast(key ? 'API key saved' : 'Using the shared demo key'));
  }
});

/* ============================ Events ============================ */

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !state && !el.dataset.recovery) return;
  const fn = actions[el.dataset.action] || recoveryActions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  Promise.resolve(fn(el, e)).catch((err) => {
    console.error(err);
    toast(`Something went wrong: ${err.message || err}`, { tone: 'error' });
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheet.pages.length) {
    e.preventDefault();
    goBack();
  }
});

// Keep sheets above the on-screen keyboard and scroll the focused field into view.
function updateViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  if (!vv) return;
  root.style.setProperty('--vvh', `${vv.height}px`);
  root.style.setProperty('--vvtop', `${vv.offsetTop}px`);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', updateViewport);
  window.visualViewport.addEventListener('scroll', updateViewport);
}
document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (t.matches && t.matches('.sheet-body input')) setTimeout(() => t.isConnected && t.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
});

/* ---------- Midnight rollover ---------- */

function checkNewDay() {
  const now = dayKey();
  if (now === ui.today) return;
  const wasOnToday = ui.date === ui.today;
  ui.today = now;
  if (wasOnToday) ui.date = now; // the diary moves on to the new day
  if (state && !sheet.pages.length) render();
}
setInterval(checkNewDay, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkNewDay();
    swRegistration?.update().catch(() => {});
  }
});
window.addEventListener('pageshow', checkNewDay);
window.addEventListener('focus', checkNewDay);

/* ============================ Updates (service worker) ============================ */

let swRegistration = null;
let reloadOnControllerChange = false;

function swAllowed() {
  return 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname));
}

function askVersion(worker) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 1500);
    ch.port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data && e.data.version);
    };
    worker.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
  });
}

async function handleWaiting(worker) {
  const version = await askVersion(worker);
  if (version === BUILD) {
    // This page already runs that version (it was loaded fresh from the network): switch quietly.
    worker.postMessage({ type: 'SKIP_WAITING' });
    return;
  }
  ui.update = { worker, version };
  if (!sheet.pages.length) render();
}

function applyUpdate() {
  const w = ui.update && ui.update.worker;
  reloadOnControllerChange = true;
  if (w) w.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => location.reload(), w ? 3000 : 0);
}

async function checkForUpdate() {
  if (!swRegistration) return false;
  try {
    await swRegistration.update();
  } catch {
    return false;
  }
  if (swRegistration.waiting) {
    await handleWaiting(swRegistration.waiting);
    return !!ui.update;
  }
  return !!swRegistration.installing;
}

async function setupServiceWorker() {
  if (!swAllowed()) return;
  try {
    swRegistration = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  } catch (err) {
    console.warn('Service worker registration failed', err);
    return;
  }
  const reg = swRegistration;
  if (!reg) return; // some browsers/settings block service workers: the app still works online
  const claimIfNeeded = () => {
    if (!navigator.serviceWorker.controller && reg.active) reg.active.postMessage({ type: 'CLAIM' });
  };
  navigator.serviceWorker.ready.then(claimIfNeeded).catch(() => {});
  if (reg.waiting && navigator.serviceWorker.controller) handleWaiting(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (!w) return;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) handleWaiting(w);
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadOnControllerChange) location.reload();
  });
}

/* ============================ Startup & recovery ============================ */

let recoveryError = null;

const recoveryActions = {
  'recovery-retry'() {
    location.reload();
  },
  async 'recovery-export'() {
    const raw = recoveryError && recoveryError.raw;
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw, null, 1);
    await shareFile(`FoodTally-unreadable-data-${dayKey()}.txt`, text || '', 'text/plain');
  },
  'recovery-restore'() {
    $('#restore-input').click();
  },
  async 'recovery-fresh'() {
    if (!confirm('Start with an empty log? A copy of the unreadable data is kept on this iPhone.')) return;
    try {
      if (recoveryError && recoveryError.raw != null) await store.quarantine(recoveryError.raw);
      await store.startFresh();
      location.reload();
    } catch (err) {
      alert(`Couldn’t start fresh: ${err.message}`);
    }
  },
};

async function restoreDuringRecovery(parsed) {
  if (!confirm(`Restore this backup (${parsed.entries.length} entries)?`)) return;
  if (recoveryError && recoveryError.raw != null) await store.quarantine(recoveryError.raw);
  await store.commit(parsed);
  location.reload();
}

function renderRecovery(err) {
  recoveryError = err;
  document.body.classList.add('no-tabs');
  $('#screen').innerHTML = `<header class="large-title"><h1>FoodTally</h1></header>
    <section class="card">
      <h2 class="card-title">Your saved data couldn’t be read</h2>
      <p class="muted">${esc(err.message)} Nothing has been deleted or overwritten.</p>
      <div class="stack">
        <button class="btn" data-recovery="1" data-action="recovery-retry">Try again</button>
        <button class="btn secondary" data-recovery="1" data-action="recovery-export">Save a copy of the raw data</button>
        <button class="btn secondary" data-recovery="1" data-action="recovery-restore">Restore from a backup file</button>
        <button class="btn secondary danger-text" data-recovery="1" data-action="recovery-fresh">Start fresh (keeps a copy)</button>
      </div>
    </section>`;
}

window.addEventListener('unhandledrejection', (e) => {
  console.error('Unhandled', e.reason);
});

async function boot() {
  updateViewport();
  try {
    await store.init();
    const result = await store.load();
    state = result.state;
    render();
    for (const note of result.notes) toast(note, { duration: 4000 });
  } catch (err) {
    console.error(err);
    if (err instanceof DataError) renderRecovery(err);
    else window.__foodtallyFatal?.(`FoodTally couldn’t open its storage: ${err.message || err}`);
    return;
  } finally {
    window.__foodtallyBooted = true;
  }
  foods.load();
  setupServiceWorker();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

boot();

// Exposed for automated tests only (read-only helpers).
window.__foodtally = { get state() { return state; }, store, ui, BUILD };
