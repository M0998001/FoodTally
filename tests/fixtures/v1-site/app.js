/* FoodTally web app: a calorie counter that runs from the iPhone home screen.
   All data is stored on the device (localStorage). No build step, no dependencies. */
'use strict';

/* ============================ Constants ============================ */

const STORAGE_KEY = 'foodtally.v1';
const KG_PER_LB = 0.45359237;

const MEALS = [
  { id: 'breakfast', title: 'Breakfast', icon: '🌅' },
  { id: 'lunch', title: 'Lunch', icon: '☀️' },
  { id: 'dinner', title: 'Dinner', icon: '🌙' },
  { id: 'snack', title: 'Snacks', icon: '🥕' },
];

const NUTRIENTS = [
  { k: 'protein', name: 'Protein', unit: 'g' },
  { k: 'carbs', name: 'Carbohydrates', unit: 'g' },
  { k: 'sugar', name: 'Sugar', unit: 'g', sub: true },
  { k: 'fiber', name: 'Fiber', unit: 'g', sub: true },
  { k: 'fat', name: 'Fat', unit: 'g' },
  { k: 'satFat', name: 'Saturated fat', unit: 'g', sub: true },
  { k: 'sodium', name: 'Sodium', unit: 'mg' },
  { k: 'chol', name: 'Cholesterol', unit: 'mg' },
];
const NUTRIENT_KEYS = ['kcal', ...NUTRIENTS.map((n) => n.k)];

const RANGES = [
  { id: '7D', days: 7 },
  { id: '30D', days: 30 },
  { id: '90D', days: 90 },
  { id: '1Y', days: 365 },
  { id: 'All', days: null },
];

const SOURCE_LABEL = {
  builtin: 'FoodTally food list',
  usda: 'USDA FoodData Central',
  custom: 'My food',
  recent: 'Recently logged',
};

const ICON_PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/></svg>';

/* ============================ Data ============================ */

function defaultData() {
  return {
    version: 1,
    entries: [],      // { id, ts, name, detail, meal, amount, n: {kcal, protein, ...}, manual, source }
    weights: {},      // { 'YYYY-MM-DD': kilograms }
    customFoods: [],  // { id, name, serving, n }
    settings: { goal: 2000, trackWeight: true, unit: 'lb', online: true, apiKey: '', hideInstallHint: false },
  };
}

function clampGoal(v) {
  v = Math.round(Number(v) / 10) * 10;
  return Number.isFinite(v) ? Math.min(6000, Math.max(800, v)) : 2000;
}

function cleanNutrients(n) {
  if (!n || typeof n !== 'object' || !Number.isFinite(Number(n.kcal))) return null;
  const out = {};
  for (const k of NUTRIENT_KEYS) {
    const v = Number(n[k]);
    if (n[k] != null && n[k] !== '' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function normalizeData(d) {
  const base = defaultData();
  if (!d || typeof d !== 'object') return base;
  const entries = (Array.isArray(d.entries) ? d.entries : [])
    .map((e) => {
      const n = e && cleanNutrients(e.n);
      if (!n || !Number.isFinite(e.ts)) return null;
      return {
        id: String(e.id || uid()),
        ts: e.ts,
        name: String(e.name || 'Food'),
        detail: e.detail ? String(e.detail) : null,
        meal: MEALS.some((m) => m.id === e.meal) ? e.meal : 'snack',
        amount: String(e.amount || ''),
        n,
        manual: !!e.manual,
        source: SOURCE_LABEL[e.source] ? e.source : 'custom',
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.ts - b.ts);
  const weights = {};
  if (d.weights && typeof d.weights === 'object') {
    for (const [k, v] of Object.entries(d.weights)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(v) && v > 0) weights[k] = v;
    }
  }
  const customFoods = (Array.isArray(d.customFoods) ? d.customFoods : [])
    .map((f) => {
      const n = f && cleanNutrients(f.n);
      if (!n || !f.name) return null;
      return { id: String(f.id || uid()), name: String(f.name), serving: String(f.serving || '1 serving'), n };
    })
    .filter(Boolean);
  const settings = Object.assign(base.settings, d.settings && typeof d.settings === 'object' ? d.settings : {});
  settings.goal = clampGoal(settings.goal);
  settings.unit = settings.unit === 'kg' ? 'kg' : 'lb';
  settings.trackWeight = settings.trackWeight !== false;
  settings.online = settings.online !== false;
  settings.apiKey = String(settings.apiKey || '');
  settings.hideInstallHint = !!settings.hideInstallHint;
  return { version: 1, entries, weights, customFoods, settings };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalizeData(JSON.parse(raw));
  } catch (err) {
    console.error('Could not read saved data', err);
  }
  return defaultData();
}

let db = loadData();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    console.error(err);
    toast('Couldn’t save. Storage may be full.');
  }
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ============================ Dates ============================ */

const pad = (n) => String(n).padStart(2, '0');

function dayKey(d = new Date()) {
  d = new Date(d);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
function daysBetween(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}
function dayTitle(key) {
  const today = dayKey();
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  return parseDay(key).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function longDate(key) {
  return parseDay(key).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
function shortDate(key) {
  return parseDay(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
/** Food logged for a past day is stamped at noon; food logged today gets the current time. */
function logTimestamp(key) {
  return key === dayKey() ? Date.now() : parseDay(key).getTime() + 12 * 3600 * 1000;
}
function suggestedMeal(date = new Date()) {
  const h = date.getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 15) return 'lunch';
  if (h >= 17 && h < 22) return 'dinner';
  return 'snack';
}
function rangeStart(rangeId, firstKey) {
  const r = RANGES.find((x) => x.id === rangeId) || RANGES[1];
  if (r.days) return addDays(dayKey(), -(r.days - 1));
  return firstKey || dayKey();
}

/* ============================ Numbers ============================ */

const NF = [0, 1, 2].map((d) => new Intl.NumberFormat(undefined, { maximumFractionDigits: d }));
const NF_SIGNED = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'always' });

const kcal = (v) => NF[0].format(Math.round(v || 0));
const amt = (v, max = 1) => NF[Math.max(0, Math.min(2, max))].format(v);
const signed = (v) => NF_SIGNED.format(Math.abs(v) < 0.05 ? 0 : v);
const plain = (v, max = 2) => String(Math.round(v * 10 ** max) / 10 ** max);

function parseNum(s) {
  if (s == null) return null;
  s = String(s).trim().replace(',', '.');
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const fromKg = (kg) => (db.settings.unit === 'lb' ? kg / KG_PER_LB : kg);
const toKg = (v) => (db.settings.unit === 'lb' ? v * KG_PER_LB : v);

/* ============================ Nutrition math ============================ */

function scaleN(n, f) {
  const out = { kcal: (n.kcal || 0) * f };
  for (const { k } of NUTRIENTS) if (n[k] != null) out[k] = n[k] * f;
  return out;
}
function addN(a, b) {
  const out = { kcal: (a.kcal || 0) + (b.kcal || 0) };
  for (const { k } of NUTRIENTS) if (a[k] != null || b[k] != null) out[k] = (a[k] || 0) + (b[k] || 0);
  return out;
}
const sumN = (list) => list.reduce(addN, { kcal: 0 });

function entriesForDay(key) {
  return db.entries.filter((e) => dayKey(e.ts) === key);
}

/** Totals per calendar day for entries on or after `startKey`, oldest first. */
function dailyTotals(startKey) {
  const map = new Map();
  for (const e of db.entries) {
    const key = dayKey(e.ts);
    if (startKey && key < startKey) continue;
    const t = map.get(key) || { key, n: { kcal: 0 }, count: 0 };
    t.n = addN(t.n, e.n);
    t.count += 1;
    map.set(key, t);
  }
  return [...map.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

function rollingAverage(totals, windowDays = 7) {
  return totals.map((t) => {
    const from = addDays(t.key, -(windowDays - 1));
    const inWindow = totals.filter((x) => x.key >= from && x.key <= t.key);
    return { key: t.key, value: inWindow.reduce((s, x) => s + x.n.kcal, 0) / inWindow.length };
  });
}

function firstEntryKey() {
  return db.entries.length ? dayKey(db.entries[0].ts) : null;
}

/* ============================ Food list & search ============================ */

let FOODS = null;
let foodsPromise = null;

function loadFoods() {
  if (!foodsPromise) {
    foodsPromise = fetch('foods.json')
      .then((r) => {
        if (!r.ok) throw new Error('foods.json ' + r.status);
        return r.json();
      })
      .then((list) => {
        FOODS = list.map((r, i) => ({
          id: 'b' + i,
          name: r.name,
          detail: r.category,
          source: 'builtin',
          serving: r.serving,
          grams: r.grams,
          // foods.json stores values per 100 g; convert to one serving.
          n: scaleN(
            cleanNutrients({
              kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat, satFat: r.satFat,
              sugar: r.sugar, fiber: r.fiber, sodium: r.sodium, chol: r.cholesterol,
            }),
            r.grams / 100,
          ),
        }));
        return FOODS;
      })
      .catch((err) => {
        foodsPromise = null;
        throw err;
      });
  }
  return foodsPromise;
}

function normalizeText(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function words(s) {
  return normalizeText(s).split(/[^a-z0-9]+/).filter(Boolean);
}
/** Tiny plural stripper: "eggs" → "egg", "berries" → "berry", "tomatoes" → "tomato". */
function singular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(oes|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
/** Lower is a better match; null = no match. Every query word must match something. */
function matchScore(text, queryWords, normalizedQuery) {
  const tw = words(text);
  const candidates = tw.concat(tw.map(singular));
  let score = 0;
  for (const qw of queryWords) {
    const q = singular(qw);
    if (candidates.some((w) => w === qw || w === q)) continue;
    if (candidates.some((w) => w.startsWith(q))) score += 1;
    else if (q.length >= 4 && candidates.some((w) => w.includes(q))) score += 3;
    else return null;
  }
  const nt = normalizeText(text);
  if (nt === normalizedQuery) score -= 10;
  else if (nt.startsWith(normalizedQuery)) score -= 5;
  if (tw.length && (singular(tw[0]) === singular(queryWords[0]) || tw[0].startsWith(queryWords[0]))) score -= 2;
  return score;
}
function rankFoods(items, query, limit) {
  const nq = normalizeText(query).trim();
  const qw = words(nq);
  if (!qw.length) return [];
  return items
    .map((item) => ({ item, s: matchScore(item.name, qw, nq) }))
    .filter((x) => x.s != null)
    .sort((a, b) => a.s - b.s || a.item.name.length - b.item.name.length)
    .slice(0, limit)
    .map((x) => x.item);
}

function servingLabel(item) {
  if (!item.grams) return item.serving;
  const lower = item.serving.toLowerCase();
  if (/ (g|ml)$/.test(lower) || / (g|ml)\)/.test(lower)) return item.serving;
  return `${item.serving} (${amt(item.grams)} g)`;
}

function customFoodItem(f) {
  return { id: 'c:' + f.id, customId: f.id, name: f.name, detail: null, source: 'custom', serving: f.serving, grams: null, n: f.n };
}
function recentItems(limit = 15) {
  const seen = new Set();
  const out = [];
  for (let i = db.entries.length - 1; i >= 0 && out.length < limit; i--) {
    const e = db.entries[i];
    const id = 'r:' + e.name.toLowerCase() + '|' + e.amount;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: e.name, detail: e.detail, source: 'recent', serving: e.amount, grams: null, n: e.n });
  }
  return out;
}

/* ---------- USDA FoodData Central ---------- */

const usdaCache = new Map();

async function usdaSearch(query) {
  const key = db.settings.apiKey.trim() || 'DEMO_KEY';
  const params = new URLSearchParams({
    api_key: key,
    query,
    pageSize: '30',
    dataType: 'Foundation,SR Legacy,Survey (FNDDS),Branded',
  });
  const res = await fetch('https://api.nal.usda.gov/fdc/v1/foods/search?' + params.toString());
  if (res.status === 429) throw new Error('Online search limit reached. Add your own free USDA API key in Settings for more searches.');
  if (res.status === 401 || res.status === 403) throw new Error('The USDA API key in Settings wasn’t accepted. Check it, or clear it to use the demo key.');
  if (!res.ok) throw new Error(`The USDA server returned an error (${res.status}). Try again later.`);
  const data = await res.json();
  const items = (data.foods || []).map(usdaItem).filter(Boolean);
  // Generic foods ("Apple, raw") first, then branded products.
  return items.filter((i) => !i.branded).concat(items.filter((i) => i.branded));
}

function usdaItem(f) {
  const vals = {};
  let kcalValue = null;
  for (const nu of f.foodNutrients || []) {
    const id = nu.nutrientId;
    const v = nu.value;
    if (id == null || v == null) continue;
    if (id === 1008 || id === 2047 || id === 2048) {
      // Energy: only accept kcal (some records also list kJ); prefer the standard value 1008.
      if (String(nu.unitName || '').toUpperCase() === 'KCAL' && (kcalValue == null || id === 1008)) kcalValue = v;
    } else {
      vals[id] = v;
    }
  }
  if (kcalValue == null) return null;
  // Search results give nutrients per 100 g (or 100 ml).
  const per100 = cleanNutrients({
    kcal: kcalValue, protein: vals[1003], carbs: vals[1005], fat: vals[1004], satFat: vals[1258],
    sugar: vals[2000] ?? vals[1063], fiber: vals[1079], sodium: vals[1093], chol: vals[1253],
  });
  let serving = '100 g';
  let grams = 100;
  const unit = String(f.servingSizeUnit || '').toLowerCase();
  if (f.servingSize > 0 && ['g', 'grm', 'gm', 'ml', 'mlt'].includes(unit)) {
    grams = f.servingSize;
    const household = String(f.householdServingFullText || '').trim();
    serving = household || `${amt(grams)} ${unit.startsWith('m') ? 'ml' : 'g'}`;
  }
  const branded = f.dataType === 'Branded';
  const brand = f.brandName || f.brandOwner;
  return {
    id: 'u' + f.fdcId,
    name: tidyCase(f.description || 'Food'),
    detail: branded ? (brand ? tidyCase(brand) : 'Branded product') : 'Generic (USDA)',
    source: 'usda',
    serving,
    grams,
    n: scaleN(per100, grams / 100),
    branded,
  };
}

function tidyCase(s) {
  s = String(s);
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s;
}

/* ============================ App state ============================ */

const ui = {
  tab: 'today',
  today: dayKey(),
  historyRange: '30D',
  historyDay: null,
  progressRange: '90D',
};

/** Items currently shown in a list, so a tap can find the full food data. */
const itemRegistry = new Map();
function reg(item) {
  itemRegistry.set(item.id, item);
  return esc(item.id);
}

const isStandalone = () =>
  window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;

/* ============================ Shared render helpers ============================ */

function nutrientRows(n, emptyText = 'No detailed nutrition info available.') {
  const known = NUTRIENTS.filter((f) => n && n[f.k] != null);
  if (!known.length) return `<div class="row"><span class="sub">${esc(emptyText)}</span></div>`;
  return known
    .map(
      (f) => `<div class="row"><span class="grow ${f.sub ? 'indent' : ''}">${f.name}</span>
        <span class="value num">${amt(n[f.k])} ${f.unit}</span></div>`,
    )
    .join('');
}

function seg(group, options, current, action = 'seg') {
  return `<div class="seg" role="tablist">${options
    .map(
      ([value, label]) =>
        `<button type="button" role="tab" aria-selected="${value === current}" class="${value === current ? 'on' : ''}"
          data-action="${action}" data-group="${group}" data-value="${esc(value)}">${esc(label)}</button>`,
    )
    .join('')}</div>`;
}

function statsGrid(items) {
  return `<div class="stats-grid">${items
    .map(([label, value]) => `<div><b>${value}</b><span>${esc(label)}</span></div>`)
    .join('')}</div>`;
}

function ringSVG(eaten, goal) {
  const p = goal > 0 ? eaten / goal : 0;
  const r = 52;
  const c = 2 * Math.PI * r;
  const color = p > 1 ? 'var(--orange)' : 'var(--accent)';
  return `<svg viewBox="0 0 120 120" class="ring" aria-hidden="true">
    <circle cx="60" cy="60" r="${r}" class="ring-track"/>
    <circle cx="60" cy="60" r="${r}" class="ring-fill" style="stroke:${color}"
      stroke-dasharray="${(Math.min(p, 1) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/>
  </svg>`;
}

/* ============================ Charts (SVG) ============================ */

function niceStep(range, count) {
  const raw = Math.max(range, 1e-6) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

function compactNumber(v) {
  return v >= 1000 ? amt(v / 1000, 1) + 'k' : amt(v, 0);
}

function xAxisLabels(startKey, endKey, x0, x1, y) {
  const n = daysBetween(startKey, endKey);
  let s = `<text x="${x0}" y="${y}" class="axis">${esc(shortDate(startKey))}</text>`;
  if (n >= 2) s += `<text x="${(x0 + x1) / 2}" y="${y}" class="axis" text-anchor="middle">${esc(shortDate(addDays(startKey, Math.round(n / 2))))}</text>`;
  if (n >= 1) s += `<text x="${x1}" y="${y}" class="axis" text-anchor="end">${esc(shortDate(endKey))}</text>`;
  return s;
}

/** Daily calorie bars with a dashed goal line, optionally a rolling-average line. */
function calorieChart({ totals, startKey, endKey, goal, average }) {
  const W = 340, H = 200, L = 34, R = 6, T = 14, B = 22;
  const n = Math.max(1, daysBetween(startKey, endKey) + 1);
  const slot = (W - L - R) / n;
  const bw = Math.max(1.2, Math.min(slot * 0.72, 26));
  const maxV = Math.max(goal, ...totals.map((t) => t.n.kcal), 1) * 1.08;
  const step = niceStep(maxV, 4);
  const top = Math.ceil(maxV / step) * step;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const xc = (key) => L + (daysBetween(startKey, key) + 0.5) * slot;

  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Daily calories chart">`;
  for (let i = 0; i * step <= top + 1e-9; i++) {
    const v = i * step;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/>`;
    s += `<text x="${L - 5}" y="${(y(v) + 3.5).toFixed(1)}" class="axis" text-anchor="end">${compactNumber(v)}</text>`;
  }
  for (const t of totals) {
    const top_ = y(t.n.kcal);
    const cls = average ? 'bar faded' : t.n.kcal > goal ? 'bar over' : 'bar';
    s += `<rect x="${(xc(t.key) - bw / 2).toFixed(1)}" y="${top_.toFixed(1)}" width="${bw.toFixed(1)}"
      height="${Math.max(0, y(0) - top_).toFixed(1)}" rx="${Math.min(3, bw / 2).toFixed(1)}" class="${cls}"/>`;
  }
  if (average && average.length) {
    const d = average.map((p, i) => `${i ? 'L' : 'M'}${xc(p.key).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
    s += `<path d="${d}" class="avg-line"/>`;
    if (average.length === 1) s += `<circle cx="${xc(average[0].key)}" cy="${y(average[0].value)}" r="3" class="weight-dot"/>`;
  }
  s += `<line x1="${L}" x2="${W - R}" y1="${y(goal).toFixed(1)}" y2="${y(goal).toFixed(1)}" class="goal-line"/>`;
  s += `<text x="${W - R}" y="${(y(goal) - 4).toFixed(1)}" class="axis" text-anchor="end">Goal</text>`;
  s += xAxisLabels(startKey, endKey, L, W - R, H - 4);
  return s + '</svg>';
}

function weightChart(points) {
  const W = 340, H = 190, L = 38, R = 10, T = 12, B = 22;
  const values = points.map((p) => p.value);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const padding = Math.max((hi - lo) * 0.15, 1);
  lo -= padding;
  hi += padding;
  const step = niceStep(hi - lo, 4);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const start = points[0].key;
  const end = points[points.length - 1].key;
  const span = Math.max(1, daysBetween(start, end));
  const x = (key) => (points.length === 1 ? (L + W - R) / 2 : L + ((W - L - R) * daysBetween(start, key)) / span);
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));

  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Weight chart">`;
  for (let i = 0; lo + i * step <= hi + 1e-9; i++) {
    const v = lo + i * step;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/>`;
    s += `<text x="${L - 5}" y="${(y(v) + 3.5).toFixed(1)}" class="axis" text-anchor="end">${amt(v, step < 1 ? 1 : 0)}</text>`;
  }
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.key).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  s += `<path d="${d}" class="weight-line"/>`;
  if (points.length <= 60) {
    for (const p of points) s += `<circle cx="${x(p.key).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="3.5" class="weight-dot"/>`;
  }
  s += xAxisLabels(start, end, L, W - R, H - 4);
  return s + '</svg>';
}

/* ============================ Screens ============================ */

function render() {
  const screen = document.getElementById('screen');
  let html = '';
  if (ui.tab === 'today') html = renderDay(ui.today, { isToday: true });
  else if (ui.tab === 'history') html = ui.historyDay ? renderDay(ui.historyDay, { back: true }) : renderHistory();
  else if (ui.tab === 'progress') html = renderProgress();
  else html = renderSettings();
  screen.innerHTML = html;
  document.querySelectorAll('.tab').forEach((t) => {
    const on = t.dataset.tab === ui.tab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-current', on ? 'page' : 'false');
  });
}

/* ---------- Day log (Today and past days) ---------- */

function renderDay(key, { isToday = false, back = false } = {}) {
  const entries = entriesForDay(key).sort((a, b) => a.ts - b.ts);
  const totals = sumN(entries.map((e) => e.n));
  const goal = db.settings.goal;
  const remaining = goal - totals.kcal;
  let h = '';

  if (isToday && !isStandalone() && !db.settings.hideInstallHint) {
    h += `<div class="banner"><span class="icon">📲</span><div class="grow"><b>Add FoodTally to your Home Screen</b>
      <p>In Safari, tap the Share button, then “Add to Home Screen.” Open it from there so it runs full-screen and keeps your log in one place.</p></div>
      <button class="close" data-action="dismiss-install" aria-label="Dismiss">✕</button></div>`;
  }

  h += `<header class="large-title"><div>
      ${back ? '<button class="back-link" data-action="back-history">‹ History</button>' : ''}
      <div class="eyebrow">${esc(longDate(key))}</div>
      <h1>${isToday ? 'Today' : esc(dayTitle(key))}</h1>
    </div>
    <button class="round-btn" data-action="add-food" data-day="${key}" aria-label="Add food">${ICON_PLUS}</button>
  </header>`;

  h += `<div class="card">
    <div class="summary">
      <div class="ring-wrap">${ringSVG(totals.kcal, goal)}
        <div class="ring-label"><b>${kcal(Math.abs(remaining))}</b><span>${remaining >= 0 ? 'left' : 'over'}</span></div>
      </div>
      <div class="summary-stats">
        <div><span>Eaten</span><b>${kcal(totals.kcal)} kcal</b></div>
        <div><span>Goal</span><b>${kcal(goal)} kcal</b></div>
        <div><span>${remaining >= 0 ? 'Remaining' : 'Over by'}</span><b>${kcal(Math.abs(remaining))} kcal</b></div>
      </div>
    </div>
    <div class="macros">
      <div><b>${amt(totals.protein || 0, 0)} g</b><span style="color:var(--blue)">Protein</span></div>
      <div><b>${amt(totals.carbs || 0, 0)} g</b><span style="color:var(--orange)">Carbs</span></div>
      <div><b>${amt(totals.fat || 0, 0)} g</b><span style="color:var(--pink)">Fat</span></div>
    </div>
  </div>`;

  if (db.settings.trackWeight) {
    const kg = db.weights[key];
    h += `<div class="group" style="margin-top:12px"><button class="row" data-action="weight" data-day="${key}">
      <span class="icon">⚖️</span><span class="grow">Weight</span>
      ${kg ? `<span class="value num">${amt(fromKg(kg))} ${db.settings.unit}</span>` : '<span class="accent">Log weight</span>'}
    </button></div>`;
  }

  for (const meal of MEALS) {
    const list = entries.filter((e) => e.meal === meal.id);
    if (!list.length) continue;
    h += `<div class="group-title"><span>${meal.icon} ${meal.title}</span>
      <span class="num">${kcal(list.reduce((s, e) => s + e.n.kcal, 0))} kcal</span></div>`;
    h += `<div class="group">${list
      .map(
        (e) => `<button class="row" data-action="edit-entry" data-id="${esc(e.id)}">
          <div class="grow"><div class="name">${esc(e.name)}</div><div class="sub one">${esc(e.amount)}</div></div>
          <div class="kcal">${kcal(e.n.kcal)} kcal${e.manual ? '<div class="sub">your value</div>' : ''}</div>
        </button>`,
      )
      .join('')}</div>`;
  }

  if (!entries.length) {
    h += `<div class="card empty" style="margin-top:12px"><div class="big">🍽️</div><h3>Nothing logged</h3>
      <p>Search for a food or enter your own calories.</p>
      <button class="btn" data-action="add-food" data-day="${key}">Add Food</button></div>`;
  } else {
    h += `<div class="group-title"><span>Nutrition totals</span></div><div class="group">${nutrientRows(totals)}</div>`;
  }
  return h;
}

/* ---------- History ---------- */

function renderHistory() {
  const startKey = rangeStart(ui.historyRange, firstEntryKey());
  const totals = dailyTotals(startKey);
  const goal = db.settings.goal;
  let h = `<header class="large-title"><h1>History</h1></header>`;
  h += seg('historyRange', RANGES.map((r) => [r.id, r.id]), ui.historyRange, 'range');

  if (!totals.length) {
    h += `<div class="card empty" style="margin-top:12px"><div class="big">📅</div><h3>No history yet</h3>
      <p>Days you log food will appear here.</p></div>`;
    return h;
  }
  const values = totals.map((t) => t.n.kcal);
  const average = values.reduce((a, b) => a + b, 0) / totals.length;
  const underGoal = totals.filter((t) => t.n.kcal <= goal).length;
  h += `<div class="card" style="margin-top:12px">
    ${calorieChart({ totals, startKey, endKey: dayKey(), goal })}
    ${statsGrid([
      ['Daily average', `${kcal(average)} kcal`],
      ['Days logged', `${totals.length}`],
      ['At or under goal', `${underGoal} of ${totals.length} days`],
      ['Highest day', `${kcal(Math.max(...values))} kcal`],
    ])}
  </div>`;
  h += `<div class="group-title"><span>Daily log</span></div><div class="group">${totals
    .slice()
    .reverse()
    .map(
      (t) => `<button class="row" data-action="open-day" data-day="${t.key}">
        <div class="grow"><div>${esc(dayTitle(t.key))}</div><div class="sub">${t.count} item${t.count === 1 ? '' : 's'}</div></div>
        <span class="kcal" style="color:${t.n.kcal > goal ? 'var(--orange)' : 'inherit'}">${kcal(t.n.kcal)} kcal</span>
        <span class="chev"></span>
      </button>`,
    )
    .join('')}</div>`;
  return h;
}

/* ---------- Progress (weight + calorie trends) ---------- */

function renderProgress() {
  const s = db.settings;
  const weightKeys = Object.keys(db.weights).sort();
  const firstKey = [firstEntryKey(), weightKeys[0]].filter(Boolean).sort()[0];
  const startKey = rangeStart(ui.progressRange, firstKey);
  const totals = dailyTotals(startKey);
  const weights = weightKeys.filter((k) => k >= startKey).map((k) => ({ key: k, value: fromKg(db.weights[k]) }));

  let h = `<header class="large-title"><h1>Progress</h1></header>`;
  h += seg('progressRange', RANGES.map((r) => [r.id, r.id]), ui.progressRange, 'range');

  if (s.trackWeight) {
    h += `<div class="group-title"><span>Weight</span></div><div class="card">`;
    if (weights.length) {
      const vals = weights.map((w) => w.value);
      const first = vals[0];
      const latest = vals[vals.length - 1];
      h += weightChart(weights);
      h += statsGrid([
        ['Latest', `${amt(latest)} ${s.unit}`],
        ['Change', weights.length > 1 ? `${signed(latest - first)} ${s.unit}` : '—'],
        ['Lowest', `${amt(Math.min(...vals))} ${s.unit}`],
        ['Highest', `${amt(Math.max(...vals))} ${s.unit}`],
      ]);
      h += `<div style="margin-top:14px"><button class="btn secondary" data-action="weight" data-day="${dayKey()}" data-allowdate="1">＋ Log Weight</button></div>`;
    } else {
      h += `<div class="empty" style="padding:14px 6px"><p>No weigh-ins in this period.</p>
        <button class="btn" data-action="weight" data-day="${dayKey()}" data-allowdate="1">Log Weight</button></div>`;
    }
    h += `</div>`;
  } else {
    h += `<div class="card" style="margin-top:12px"><b>Weight tracking is off</b>
      <p class="sub" style="font-size:15px;margin:6px 0 12px">Turn it on to log your weight each day and compare it with your calorie intake.</p>
      <button class="btn" data-action="enable-weight">Turn On Weight Tracking</button></div>`;
  }

  h += `<div class="group-title"><span>Calorie intake</span></div><div class="card">`;
  if (totals.length) {
    const average = totals.reduce((a, t) => a + t.n.kcal, 0) / totals.length;
    const diff = average - s.goal;
    h += calorieChart({ totals, startKey, endKey: dayKey(), goal: s.goal, average: rollingAverage(totals) });
    h += statsGrid([
      ['Daily average', `${kcal(average)} kcal`],
      ['vs. goal', `${diff >= 0 ? '+' : '−'}${kcal(Math.abs(diff))} kcal/day`],
    ]);
  } else {
    h += `<p class="sub" style="margin:0;font-size:15px">No food logged in this period.</p>`;
  }
  h += `</div>`;
  if (totals.length) h += `<div class="footnote">Bars are daily totals; the line is your 7-day average.</div>`;

  if (s.trackWeight && weights.length >= 2) {
    const first = weights[0];
    const last = weights[weights.length - 1];
    const change = last.value - first.value;
    const days = Math.max(1, daysBetween(first.key, last.key));
    let text = `Between ${esc(shortDate(first.key))} and ${esc(shortDate(last.key))}, your weight changed by
      <b>${signed(change)} ${s.unit}</b> (about ${signed((change / days) * 7)} ${s.unit} per week).`;
    const same = totals.filter((t) => t.key >= first.key && t.key <= last.key);
    if (same.length) {
      const avg = same.reduce((a, t) => a + t.n.kcal, 0) / same.length;
      text += ` Over that time you averaged <b>${kcal(avg)} kcal a day</b> on the ${same.length} day${same.length === 1 ? '' : 's'} you logged food (goal: ${kcal(s.goal)} kcal).`;
    }
    h += `<div class="group-title"><span>Summary</span></div><div class="card"><p class="summary-text">${text}</p></div>`;
  }

  if (s.trackWeight && weights.length) {
    h += `<div class="group-title"><span>Weigh-ins</span></div><div class="group">${weights
      .slice()
      .reverse()
      .map(
        (w) => `<button class="row" data-action="weight" data-day="${w.key}">
          <span class="grow">${esc(dayTitle(w.key))}</span><span class="value num">${amt(w.value)} ${s.unit}</span><span class="chev"></span>
        </button>`,
      )
      .join('')}</div>`;
  }
  return h;
}

/* ---------- Settings ---------- */

function renderSettings() {
  const s = db.settings;
  return `<header class="large-title"><h1>Settings</h1></header>

  <div class="group-title"><span>Daily goal</span></div>
  <div class="group"><div class="row">
    <span class="grow">Calories</span>
    <input class="field num" id="goal-input" inputmode="numeric" value="${s.goal}" aria-label="Daily calorie goal" style="max-width:80px">
    <span class="unit">kcal</span>
    <div class="stepper"><button data-action="goal-step" data-dir="-1" aria-label="Decrease">−</button><button data-action="goal-step" data-dir="1" aria-label="Increase">+</button></div>
  </div></div>

  <div class="group-title"><span>Weight</span></div>
  <div class="group">
    <label class="row"><span class="grow">Track my weight</span><input type="checkbox" class="switch" data-setting="trackWeight" ${s.trackWeight ? 'checked' : ''}></label>
    ${s.trackWeight ? `<div class="row"><span class="grow">Units</span><div style="width:150px">${seg('unit', [['lb', 'lb'], ['kg', 'kg']], s.unit, 'set-unit')}</div></div>` : ''}
  </div>
  <div class="footnote">Optional. Log a weight each day and see it next to your calorie intake on the Progress tab.</div>

  <div class="group-title"><span>Food database</span></div>
  <div class="group">
    <label class="row"><span class="grow">Search USDA database online</span><input type="checkbox" class="switch" data-setting="online" ${s.online ? 'checked' : ''}></label>
    ${s.online ? `<div class="row"><span>API key</span><input class="field" id="api-key" value="${esc(s.apiKey)}" placeholder="Optional" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off"></div>
    <a class="row" href="https://api.data.gov/signup/" target="_blank" rel="noopener"><span class="grow accent">Get a free API key</span><span class="chev"></span></a>` : ''}
  </div>
  <div class="footnote">Without a key, FoodTally uses USDA’s shared demo key, which allows about 30 online searches an hour. A free personal key allows 1,000 an hour. The built-in list of common foods always works offline.</div>

  <div class="group-title"><span>Your data</span></div>
  <div class="group">
    <button class="row" data-action="export" data-kind="daily"><span class="grow">Export daily totals (CSV)</span><span class="chev"></span></button>
    <button class="row" data-action="export" data-kind="food"><span class="grow">Export food log (CSV)</span><span class="chev"></span></button>
    <button class="row" data-action="export" data-kind="weights"><span class="grow">Export weights (CSV)</span><span class="chev"></span></button>
  </div>
  <div class="group">
    <button class="row" data-action="backup"><span class="grow">Back up all data</span><span class="chev"></span></button>
    <button class="row" data-action="restore"><span class="grow">Restore from backup</span><span class="chev"></span></button>
    <button class="row" data-action="erase"><span class="grow danger">Erase all data</span></button>
  </div>
  <div class="footnote">Your log is stored only on this iPhone, inside the FoodTally Home Screen app. Back it up now and then (to Files or iCloud Drive) so you don’t lose it if you delete the app.</div>

  <div class="group-title"><span>About</span></div>
  <div class="group">
    <div class="row"><span class="grow">Version</span><span class="value">1.0 (web)</span></div>
    <div class="row"><span class="grow">Entries logged</span><span class="value num">${NF[0].format(db.entries.length)}</span></div>
  </div>
  <div class="footnote">Nutrition values are averages and estimates. Food data from USDA FoodData Central. FoodTally is not medical advice.</div>`;
}

/* ============================ Sheets (modal pages) ============================ */

const sheet = { pages: [] };
const topPage = () => sheet.pages[sheet.pages.length - 1];

function openSheet(page) {
  const root = document.getElementById('sheet-root');
  root.innerHTML = `<div class="backdrop"></div><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-page"></div></div>`;
  sheet.pages = [page];
  document.body.classList.add('sheet-open');
  renderSheetPage();
  requestAnimationFrame(() => {
    root.querySelector('.backdrop').classList.add('open');
    root.querySelector('.sheet').classList.add('open');
  });
}
function pushPage(page) {
  sheet.pages.push(page);
  renderSheetPage();
}
function popPage() {
  sheet.pages.pop();
  if (!sheet.pages.length) closeSheet();
  else renderSheetPage();
}
function closeSheet() {
  const root = document.getElementById('sheet-root');
  sheet.pages.forEach((p) => clearTimeout(p.timer));
  sheet.pages = [];
  document.body.classList.remove('sheet-open');
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  const s = root.querySelector('.sheet');
  const b = root.querySelector('.backdrop');
  if (s) s.classList.remove('open');
  if (b) b.classList.remove('open');
  setTimeout(() => {
    if (!sheet.pages.length) root.innerHTML = '';
  }, 320);
  render();
}
function renderSheetPage() {
  const page = topPage();
  const el = document.querySelector('#sheet-root .sheet-page');
  if (!page || !el) return;
  el.innerHTML = PAGES[page.type].render(page);
  if (PAGES[page.type].mount) PAGES[page.type].mount(page, el);
}

function sheetBar({ left, leftAction, title, right, rightAction, rightDisabled }) {
  return `<header class="sheet-bar">
    ${left ? `<button class="left" data-action="${leftAction}">${left}</button>` : '<span></span>'}
    <h2>${esc(title)}</h2>
    ${right ? `<button class="right" id="sheet-primary" data-action="${rightAction}" ${rightDisabled ? 'disabled' : ''}>${right}</button>` : '<span></span>'}
  </header>`;
}

const PAGES = {};

/* ---------- Add Food: search ---------- */

PAGES.add = {
  render(p) {
    return `${sheetBar({ left: 'Cancel', leftAction: 'sheet-close', title: 'Add Food' })}
      <div class="search-wrap"><div class="search">${ICON_SEARCH}
        <input id="food-search" type="search" placeholder="Search foods" value="${esc(p.query)}"
          autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search" aria-label="Search foods">
        <button class="clear" data-action="clear-search" aria-label="Clear search" ${p.query ? '' : 'hidden'}>✕</button>
      </div></div>
      <div class="sheet-body" id="add-results"></div>`;
  },
  mount(p, el) {
    const input = el.querySelector('#food-search');
    input.addEventListener('input', () => {
      p.query = input.value;
      el.querySelector('.clear').hidden = !p.query;
      scheduleOnlineSearch(p);
      updateAddResults(p);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
    el.querySelector('#add-results').addEventListener('scroll', () => input.blur(), { passive: true });
    updateAddResults(p);
    if (!FOODS) loadFoods().then(() => topPage() === p && updateAddResults(p)).catch(() => {});
    if (p.focus) {
      p.focus = false;
      input.focus({ preventScroll: true });
    }
  },
};

function foodRow(item) {
  const sub = item.detail && item.source !== 'builtin' ? `${item.detail} · ${servingLabel(item)}` : servingLabel(item);
  return `<button class="row" data-action="pick-food" data-id="${reg(item)}">
    <div class="grow"><div class="name">${esc(item.name)}</div><div class="sub one">${esc(sub)}</div></div>
    <span class="value num">${kcal(item.n.kcal)} kcal</span><span class="chev"></span>
  </button>`;
}

function updateAddResults(p) {
  const box = document.getElementById('add-results');
  if (!box) return;
  itemRegistry.clear();
  const q = p.query.trim();
  let h = '';

  if (!q) {
    h += `<div class="group"><button class="row" data-action="manual" data-name="">
      <span class="icon">✏️</span><span class="grow accent">Quick add / enter my own calories</span><span class="chev"></span></button></div>`;
    const recents = recentItems();
    if (recents.length) h += `<div class="group-title"><span>Recent</span></div><div class="group">${recents.map(foodRow).join('')}</div>`;
    if (db.customFoods.length) {
      const foods = db.customFoods.slice().sort((a, b) => a.name.localeCompare(b.name));
      h += `<div class="group-title"><span>My Foods</span></div><div class="group">${foods
        .map((f) => {
          const item = customFoodItem(f);
          return `<div class="row-split">${foodRow(item)}<button class="trailing" data-action="delete-custom" data-id="${esc(f.id)}" aria-label="Delete ${esc(f.name)} from My Foods">🗑</button></div>`;
        })
        .join('')}</div>`;
    }
    h += `<div class="footnote">Search ${FOODS ? FOODS.length : 'hundreds of'} common foods instantly, plus the USDA FoodData Central database of generic and brand-name foods when you’re online.</div>`;
    box.innerHTML = h;
    return;
  }

  h += `<div class="group"><button class="row" data-action="manual" data-name="${esc(q)}">
    <span class="icon">✏️</span><span class="grow accent">Add “${esc(q)}” with my own calories</span><span class="chev"></span></button></div>`;

  const mine = rankFoods(db.customFoods.map(customFoodItem), q, 20);
  if (mine.length) h += `<div class="group-title"><span>My Foods</span></div><div class="group">${mine.map(foodRow).join('')}</div>`;

  if (FOODS) {
    const builtIn = rankFoods(FOODS, q, 40);
    if (builtIn.length) h += `<div class="group-title"><span>Common foods</span></div><div class="group">${builtIn.map(foodRow).join('')}</div>`;
  } else {
    h += `<div class="group-title"><span>Common foods</span></div><div class="group"><div class="row"><div class="spinner"></div><span class="sub">Loading…</span></div></div>`;
  }

  if (db.settings.online) {
    const o = p.online || { status: 'idle' };
    h += `<div class="group-title"><span>USDA FoodData Central</span></div><div class="group">`;
    if (o.status === 'idle') {
      h += `<div class="row"><span class="sub">Keep typing to search online.</span></div>`;
    } else if (o.status === 'loading') {
      h += `<div class="row"><div class="spinner"></div><span class="sub">Searching USDA…</span></div>`;
    } else if (o.status === 'loaded') {
      h += o.results.length ? o.results.map(foodRow).join('') : `<div class="row"><span class="sub">No matches in the USDA database.</span></div>`;
    } else if (o.status === 'error') {
      h += `<div class="row col"><span class="sub">${esc(o.message)}</span></div>
        <button class="row" data-action="retry-online"><span class="grow accent">Try again</span></button>`;
    }
    h += `</div>`;
  }
  box.innerHTML = h;
}

function scheduleOnlineSearch(p) {
  clearTimeout(p.timer);
  p.token = (p.token || 0) + 1;
  const q = p.query.trim();
  if (!db.settings.online || q.length < 2) {
    p.online = { status: 'idle' };
    return;
  }
  const cached = usdaCache.get(q.toLowerCase());
  if (cached) {
    p.online = { status: 'loaded', results: cached };
    return;
  }
  p.online = { status: 'loading' };
  const token = p.token;
  // Wait for a pause in typing before searching.
  p.timer = setTimeout(() => runOnlineSearch(p, q, token), 600);
}

async function runOnlineSearch(p, q, token) {
  try {
    const results = await usdaSearch(q);
    usdaCache.set(q.toLowerCase(), results);
    if (token !== p.token) return;
    p.online = { status: 'loaded', results };
  } catch (err) {
    if (token !== p.token) return;
    let message = err && err.message ? err.message : 'Search failed.';
    if (err instanceof TypeError) {
      message = navigator.onLine === false
        ? 'You’re offline. Common foods and My Foods still work.'
        : 'Couldn’t reach the USDA database right now. Common foods and My Foods still work.';
    }
    p.online = { status: 'error', message };
  }
  if (topPage() === p) updateAddResults(p);
}

/* ---------- Log a food ---------- */

PAGES.log = {
  render(p) {
    const it = p.item;
    return `${sheetBar({ left: '‹ Back', leftAction: 'sheet-back', title: 'Log Food', right: 'Add', rightAction: 'log-save' })}
    <div class="sheet-body">
      <div class="group"><div class="row col">
        <div class="title">${esc(it.name)}</div>
        ${it.detail ? `<div class="sub">${esc(it.detail)}</div>` : ''}
        <div class="sub">${esc(SOURCE_LABEL[it.source] || '')}</div>
      </div></div>

      <div class="group-title"><span>Amount</span></div>
      <div class="group">
        ${it.grams ? `<div class="row">${seg('logmode', [['servings', 'Servings'], ['grams', 'Grams']], p.mode)}</div>` : ''}
        <div class="row">
          <input id="log-amount" class="field left big num" inputmode="decimal" value="${esc(p.amount)}" aria-label="Amount">
          <span class="value" id="log-unit">${p.mode === 'grams' ? 'grams' : 'serving(s)'}</span>
          <div class="stepper"><button data-action="log-step" data-dir="-1" aria-label="Less">−</button><button data-action="log-step" data-dir="1" aria-label="More">+</button></div>
        </div>
        <div class="row" id="log-serving-row" ${p.mode === 'grams' ? 'hidden' : ''}>
          <span class="grow">1 serving</span><span class="value">${esc(servingLabel(it))}</span>
        </div>
      </div>

      <div class="group-title"><span>Calories</span></div>
      <div class="group">
        <div class="row"><span class="grow">Estimated</span><b class="num" id="log-est">—</b></div>
        <label class="row"><span class="grow">Enter my own calories</span><input type="checkbox" class="switch" id="log-own" ${p.own ? 'checked' : ''}></label>
        <div class="row" id="log-own-row" ${p.own ? '' : 'hidden'}>
          <span class="grow">My calories</span>
          <input id="log-own-val" class="field num" inputmode="numeric" value="${esc(p.ownVal)}" placeholder="0" aria-label="My calories">
          <span class="unit">kcal</span>
        </div>
      </div>
      <div class="footnote" id="log-own-note" ${p.own ? '' : 'hidden'}>Your number is logged instead of the estimate. Other nutrients are still estimated from the database.</div>

      <div class="group-title"><span>Nutrition for this amount</span></div>
      <div class="group" id="log-nutrients"></div>

      <div class="group-title"><span>Meal</span></div>
      <div class="group"><div class="row">${seg('meal', MEALS.map((m) => [m.id, m.title]), p.meal)}</div></div>
    </div>`;
  },
  mount(p, el) {
    el.querySelector('#log-amount').addEventListener('input', (e) => {
      p.amount = e.target.value;
      refreshLog(p);
    });
    el.querySelector('#log-own').addEventListener('change', (e) => {
      p.own = e.target.checked;
      if (p.own && !p.ownVal) {
        const est = logEstimate(p);
        if (est) p.ownVal = String(Math.round(est.kcal));
        el.querySelector('#log-own-val').value = p.ownVal;
      }
      el.querySelector('#log-own-row').hidden = !p.own;
      el.querySelector('#log-own-note').hidden = !p.own;
      refreshLog(p);
    });
    el.querySelector('#log-own-val').addEventListener('input', (e) => {
      p.ownVal = e.target.value;
      refreshLog(p);
    });
    refreshLog(p);
  },
};

function logEstimate(p) {
  const amount = parseNum(p.amount);
  if (!(amount > 0)) return null;
  if (p.mode === 'grams') return p.item.grams ? scaleN(p.item.n, amount / p.item.grams) : null;
  return scaleN(p.item.n, amount);
}
function logFinal(p) {
  const est = logEstimate(p);
  if (!est) return null;
  if (!p.own) return est;
  const v = parseNum(p.ownVal);
  if (v == null || v < 0) return null;
  return Object.assign({}, est, { kcal: v });
}
function logAmountText(p) {
  const amount = parseNum(p.amount);
  const label = servingLabel(p.item);
  if (!(amount > 0)) return label;
  if (p.mode === 'grams') return `${amt(amount)} g`;
  return amount === 1 ? label : `${amt(amount, 2)} × ${label}`;
}
function refreshLog(p) {
  const est = logEstimate(p);
  const estEl = document.getElementById('log-est');
  if (!estEl) return;
  estEl.textContent = est ? `${kcal(est.kcal)} kcal` : '—';
  estEl.style.textDecoration = p.own ? 'line-through' : 'none';
  estEl.style.color = p.own ? 'var(--text2)' : '';
  document.getElementById('log-nutrients').innerHTML = est ? nutrientRows(est) : `<div class="row"><span class="sub">Enter an amount.</span></div>`;
  document.getElementById('sheet-primary').disabled = !logFinal(p);
}

/* ---------- Enter a food manually ---------- */

PAGES.manual = {
  render(p) {
    return `${sheetBar({ left: '‹ Back', leftAction: 'sheet-back', title: 'Enter Food', right: 'Add', rightAction: 'manual-save', rightDisabled: true })}
    <div class="sheet-body">
      <div class="group-title"><span>Food</span></div>
      <div class="group">
        <div class="row"><input class="field left" id="m-name" value="${esc(p.name)}" placeholder="Name (optional for quick add)" aria-label="Name"></div>
        <div class="row"><input class="field left" id="m-serving" value="1 serving" placeholder="Serving, e.g. 1 bowl" aria-label="Serving"></div>
      </div>
      <div class="group-title"><span>Calories</span></div>
      <div class="group"><div class="row"><span class="grow">Calories</span>
        <input class="field num" id="m-kcal" inputmode="decimal" placeholder="Required" aria-label="Calories"><span class="unit">kcal</span></div></div>
      <div class="group-title"><span>Other nutrition (optional)</span></div>
      <div class="group">${NUTRIENTS.map(
        (f) => `<div class="row"><span class="grow ${f.sub ? 'indent' : ''}">${f.name}</span>
          <input class="field num" data-k="${f.k}" inputmode="decimal" placeholder="—" aria-label="${f.name}"><span class="unit">${f.unit}</span></div>`,
      ).join('')}</div>
      <div class="footnote">Fill in whatever is on the label. Leave the rest blank.</div>
      <div class="group-title"><span>Meal</span></div>
      <div class="group">
        <div class="row">${seg('meal', MEALS.map((m) => [m.id, m.title]), p.meal)}</div>
        <label class="row" id="m-save-row" ${p.name.trim() ? '' : 'hidden'}><span class="grow">Save to My Foods</span><input type="checkbox" class="switch" id="m-save" checked></label>
      </div>
    </div>`;
  },
  mount(p, el) {
    const update = () => {
      el.querySelector('#m-save-row').hidden = !el.querySelector('#m-name').value.trim();
      document.getElementById('sheet-primary').disabled = !manualNutrients(el);
    };
    el.addEventListener('input', update);
    update();
    const kcalInput = el.querySelector('#m-kcal');
    if (p.name) kcalInput.focus({ preventScroll: true });
  },
};

function manualNutrients(el) {
  const v = parseNum(el.querySelector('#m-kcal').value);
  if (v == null || v < 0) return null;
  const n = { kcal: v };
  el.querySelectorAll('[data-k]').forEach((input) => {
    const x = parseNum(input.value);
    if (x != null && x >= 0) n[input.dataset.k] = x;
  });
  return n;
}

/* ---------- Edit an entry ---------- */

PAGES.edit = {
  render(p) {
    const e = db.entries.find((x) => x.id === p.id);
    if (!e) return `${sheetBar({ left: 'Close', leftAction: 'sheet-close', title: 'Edit Entry' })}<div class="sheet-body"><p>This entry no longer exists.</p></div>`;
    const d = new Date(e.ts);
    return `${sheetBar({ left: 'Cancel', leftAction: 'sheet-close', title: 'Edit Entry', right: 'Save', rightAction: 'edit-save' })}
    <div class="sheet-body">
      <div class="group-title"><span>Food</span></div>
      <div class="group">
        <div class="row"><input class="field left" id="e-name" value="${esc(e.name)}" aria-label="Name"></div>
        <div class="row"><input class="field left" id="e-amount" value="${esc(e.amount)}" placeholder="Amount" aria-label="Amount"></div>
      </div>
      <div class="group-title"><span>Calories</span></div>
      <div class="group"><div class="row"><span class="grow">Calories</span>
        <input class="field num" id="e-kcal" inputmode="decimal" value="${Math.round(e.n.kcal)}" aria-label="Calories"><span class="unit">kcal</span></div></div>
      ${e.manual ? '<div class="footnote">You entered this calorie amount yourself.</div>' : ''}
      <div class="group-title"><span>Meal & time</span></div>
      <div class="group">
        <div class="row">${seg('meal', MEALS.map((m) => [m.id, m.title]), p.meal)}</div>
        <div class="row"><span class="grow">Time</span><input type="time" class="field" id="e-time" value="${pad(d.getHours())}:${pad(d.getMinutes())}" aria-label="Time"></div>
      </div>
      <div class="group-title"><span>Nutrition</span></div>
      <div class="group">${nutrientRows(e.n)}</div>
      <div class="group" style="margin-top:24px"><button class="row center" data-action="edit-delete"><span class="danger">Delete Entry</span></button></div>
    </div>`;
  },
  mount(p, el) {
    const check = () => {
      const v = parseNum(el.querySelector('#e-kcal')?.value);
      const name = el.querySelector('#e-name')?.value.trim();
      const btn = document.getElementById('sheet-primary');
      if (btn) btn.disabled = v == null || v < 0 || !name;
    };
    el.addEventListener('input', check);
    check();
  },
};

/* ---------- Log weight ---------- */

PAGES.weight = {
  render(p) {
    const kg = db.weights[p.day];
    const today = dayKey();
    return `${sheetBar({ left: 'Cancel', leftAction: 'sheet-close', title: kg ? 'Update Weight' : 'Log Weight', right: 'Save', rightAction: 'weight-save' })}
    <div class="sheet-body">
      <div class="group" style="margin-top:6px">
        <div class="row"><span class="grow">Date</span>
          ${p.allowDate ? `<input type="date" class="field" id="w-date" value="${p.day}" max="${today}" aria-label="Date">` : `<span class="value">${esc(dayTitle(p.day))}</span>`}
        </div>
        <div class="row">
          <input class="field left big num" id="w-value" inputmode="decimal" placeholder="0.0" value="${kg ? plain(fromKg(kg), 1) : ''}" aria-label="Weight">
          <span class="value">${db.settings.unit}</span>
        </div>
      </div>
      <div class="footnote">One weigh-in per day. Logging again on the same day replaces it.</div>
      ${kg ? `<div class="group" style="margin-top:24px"><button class="row center" data-action="weight-delete"><span class="danger">Delete This Weigh-in</span></button></div>` : ''}
    </div>`;
  },
  mount(p, el) {
    const input = el.querySelector('#w-value');
    const check = () => {
      const v = parseNum(input.value);
      document.getElementById('sheet-primary').disabled = !(v > 0 && v < 1500);
    };
    input.addEventListener('input', check);
    const dateInput = el.querySelector('#w-date');
    if (dateInput) {
      dateInput.addEventListener('change', () => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput.value)) return;
        p.day = dateInput.value > dayKey() ? dayKey() : dateInput.value;
        renderSheetPage();
      });
    }
    check();
    if (!input.value) input.focus({ preventScroll: true });
  },
};

/* ============================ Actions ============================ */

const actions = {
  tab(el) {
    const tab = el.dataset.tab;
    if (tab === ui.tab && tab === 'history') ui.historyDay = null;
    ui.tab = tab;
    render();
    window.scrollTo(0, 0);
  },
  'add-food'(el) {
    openSheet({ type: 'add', day: el.dataset.day || ui.today, query: '', online: { status: 'idle' }, focus: true });
  },
  'edit-entry'(el) {
    const e = db.entries.find((x) => x.id === el.dataset.id);
    if (e) openSheet({ type: 'edit', id: e.id, meal: e.meal });
  },
  weight(el) {
    openSheet({ type: 'weight', day: el.dataset.day || dayKey(), allowDate: el.dataset.allowdate === '1' });
  },
  'enable-weight'() {
    db.settings.trackWeight = true;
    save();
    render();
  },
  'open-day'(el) {
    ui.historyDay = el.dataset.day;
    render();
    window.scrollTo(0, 0);
  },
  'back-history'() {
    ui.historyDay = null;
    render();
  },
  range(el) {
    ui[el.dataset.group] = el.dataset.value;
    render();
  },
  'set-unit'(el) {
    db.settings.unit = el.dataset.value === 'kg' ? 'kg' : 'lb';
    save();
    render();
  },
  'dismiss-install'() {
    db.settings.hideInstallHint = true;
    save();
    render();
  },
  'goal-step'(el) {
    db.settings.goal = clampGoal(db.settings.goal + 50 * Number(el.dataset.dir));
    save();
    render();
  },

  /* Segmented controls inside sheets */
  seg(el) {
    const p = topPage();
    if (!p) return;
    const { group, value } = el.dataset;
    el.parentElement.querySelectorAll('button').forEach((b) => {
      const on = b === el;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    if (group === 'meal') p.meal = value;
    if (group === 'logmode' && value !== p.mode) {
      const amount = parseNum(p.amount);
      const g = p.item.grams;
      if (amount > 0 && g) p.amount = value === 'grams' ? plain(amount * g, 0) : plain(amount / g, 2);
      p.mode = value;
      document.getElementById('log-amount').value = p.amount;
      document.getElementById('log-unit').textContent = value === 'grams' ? 'grams' : 'serving(s)';
      document.getElementById('log-serving-row').hidden = value === 'grams';
      refreshLog(p);
    }
  },

  'sheet-close'() {
    closeSheet();
  },
  'sheet-back'() {
    popPage();
  },
  'clear-search'() {
    const p = topPage();
    const input = document.getElementById('food-search');
    p.query = '';
    input.value = '';
    input.dispatchEvent(new Event('input'));
    input.focus();
  },
  'retry-online'() {
    const p = topPage();
    usdaCache.delete(p.query.trim().toLowerCase());
    scheduleOnlineSearch(p);
    updateAddResults(p);
  },
  'pick-food'(el) {
    const item = itemRegistry.get(el.dataset.id);
    const p = topPage();
    if (!item || !p) return;
    if (document.activeElement) document.activeElement.blur();
    pushPage({ type: 'log', item, day: p.day, mode: 'servings', amount: '1', meal: suggestedMeal(), own: false, ownVal: '' });
  },
  manual(el) {
    const p = topPage();
    if (document.activeElement) document.activeElement.blur();
    pushPage({ type: 'manual', day: p.day, name: el.dataset.name || '', meal: suggestedMeal() });
  },
  'delete-custom'(el) {
    const f = db.customFoods.find((x) => x.id === el.dataset.id);
    if (!f || !confirm(`Remove “${f.name}” from My Foods? Entries you already logged are kept.`)) return;
    db.customFoods = db.customFoods.filter((x) => x.id !== f.id);
    save();
    updateAddResults(topPage());
  },
  'log-step'(el) {
    const p = topPage();
    const step = p.mode === 'grams' ? 10 : 0.5;
    const next = Math.max(0, (parseNum(p.amount) || 0) + step * Number(el.dataset.dir));
    p.amount = plain(next, 2);
    document.getElementById('log-amount').value = p.amount;
    refreshLog(p);
  },
  'log-save'() {
    const p = topPage();
    const n = logFinal(p);
    if (!n) return;
    addEntry({
      name: p.item.name,
      detail: p.item.detail || null,
      meal: p.meal,
      amount: logAmountText(p),
      n,
      manual: p.own,
      source: p.item.source,
      ts: logTimestamp(p.day),
    });
    closeSheet();
    toast(`Added ${kcal(n.kcal)} kcal`);
  },
  'manual-save'() {
    const p = topPage();
    const el = document.querySelector('#sheet-root .sheet-page');
    const n = manualNutrients(el);
    if (!n) return;
    const name = el.querySelector('#m-name').value.trim();
    const serving = el.querySelector('#m-serving').value.trim() || '1 serving';
    addEntry({ name: name || 'Quick add', detail: null, meal: p.meal, amount: serving, n, manual: true, source: 'custom', ts: logTimestamp(p.day) });
    if (name && el.querySelector('#m-save').checked) {
      const existing = db.customFoods.find((f) => f.name.toLowerCase() === name.toLowerCase());
      if (existing) Object.assign(existing, { name, serving, n });
      else db.customFoods.push({ id: uid(), name, serving, n });
      save();
    }
    closeSheet();
    toast(`Added ${kcal(n.kcal)} kcal`);
  },
  'edit-save'() {
    const p = topPage();
    const e = db.entries.find((x) => x.id === p.id);
    const el = document.querySelector('#sheet-root .sheet-page');
    if (!e) return closeSheet();
    const v = parseNum(el.querySelector('#e-kcal').value);
    const name = el.querySelector('#e-name').value.trim();
    if (v == null || v < 0 || !name) return;
    if (Math.round(v) !== Math.round(e.n.kcal)) {
      e.n = Object.assign({}, e.n, { kcal: v });
      e.manual = true;
    }
    e.name = name;
    e.amount = el.querySelector('#e-amount').value.trim();
    e.meal = p.meal;
    const time = el.querySelector('#e-time').value;
    if (/^\d{2}:\d{2}$/.test(time)) {
      const d = new Date(e.ts);
      d.setHours(Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0, 0);
      e.ts = d.getTime();
    }
    db.entries.sort((a, b) => a.ts - b.ts);
    save();
    closeSheet();
  },
  'edit-delete'() {
    const p = topPage();
    db.entries = db.entries.filter((x) => x.id !== p.id);
    save();
    closeSheet();
    toast('Entry deleted');
  },
  'weight-save'() {
    const p = topPage();
    const v = parseNum(document.getElementById('w-value').value);
    if (!(v > 0 && v < 1500)) return;
    db.weights[p.day] = toKg(v);
    save();
    closeSheet();
    toast('Weight saved');
  },
  'weight-delete'() {
    const p = topPage();
    if (!confirm('Delete this weigh-in?')) return;
    delete db.weights[p.day];
    save();
    closeSheet();
  },

  /* Data */
  export(el) {
    const kind = el.dataset.kind;
    if (kind === 'food') shareFile('FoodTally-food-log.csv', csvFoodLog(), 'text/csv');
    else if (kind === 'weights') shareFile('FoodTally-weights.csv', csvWeights(), 'text/csv');
    else shareFile('FoodTally-daily-totals.csv', csvDailyTotals(), 'text/csv');
  },
  backup() {
    shareFile(`FoodTally-backup-${dayKey()}.json`, JSON.stringify(db, null, 1), 'application/json');
  },
  restore() {
    document.getElementById('restore-input').click();
  },
  erase() {
    if (!confirm('Erase all food entries, weights and My Foods from this device? This can’t be undone.')) return;
    const settings = db.settings;
    db = defaultData();
    db.settings = settings;
    save();
    render();
    toast('All data erased');
  },
};

function addEntry(e) {
  db.entries.push(Object.assign({ id: uid() }, e));
  db.entries.sort((a, b) => a.ts - b.ts);
  save();
}

/* ============================ Export / backup ============================ */

function csvField(s) {
  s = String(s ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csvNum = (v) => (v == null ? '' : (Math.round(v * 10) / 10).toFixed(1));

function csvFoodLog() {
  const lines = ['date,time,meal,food,amount,calories,protein_g,carbs_g,fat_g,saturated_fat_g,sugar_g,fiber_g,sodium_mg,cholesterol_mg,calories_entered_manually'];
  for (const e of db.entries) {
    const d = new Date(e.ts);
    const n = e.n;
    lines.push([
      dayKey(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      (MEALS.find((m) => m.id === e.meal) || MEALS[3]).title,
      csvField(e.name), csvField(e.amount),
      csvNum(n.kcal), csvNum(n.protein), csvNum(n.carbs), csvNum(n.fat), csvNum(n.satFat),
      csvNum(n.sugar), csvNum(n.fiber), csvNum(n.sodium), csvNum(n.chol), e.manual ? 'yes' : 'no',
    ].join(','));
  }
  return lines.join('\n') + '\n';
}
function csvDailyTotals() {
  const unit = db.settings.unit;
  const lines = [`date,calories,protein_g,carbs_g,fat_g,sugar_g,sodium_mg,cholesterol_mg,items_logged,weight_${unit}`];
  for (const t of dailyTotals(null)) {
    const n = t.n;
    const kg = db.weights[t.key];
    lines.push([t.key, csvNum(n.kcal), csvNum(n.protein), csvNum(n.carbs), csvNum(n.fat), csvNum(n.sugar),
      csvNum(n.sodium), csvNum(n.chol), t.count, kg ? csvNum(fromKg(kg)) : ''].join(','));
  }
  return lines.join('\n') + '\n';
}
function csvWeights() {
  const unit = db.settings.unit;
  const lines = [`date,weight_${unit}`];
  for (const key of Object.keys(db.weights).sort()) lines.push(`${key},${csvNum(fromKg(db.weights[key]))}`);
  return lines.join('\n') + '\n';
}

async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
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
}

document.getElementById('restore-input').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.entries)) throw new Error('not a backup');
    const incoming = normalizeData(parsed);
    if (!confirm(`Replace the data on this device with this backup (${incoming.entries.length} entries, ${Object.keys(incoming.weights).length} weigh-ins)?`)) return;
    db = incoming;
    save();
    render();
    toast('Backup restored');
  } catch (err) {
    alert('That file isn’t a FoodTally backup.');
  }
});

/* ============================ Events ============================ */

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) {
    e.preventDefault();
    fn(el, e);
  }
});

// Settings inputs on the main screen.
document.getElementById('screen').addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.setting) {
    db.settings[t.dataset.setting] = t.checked;
    save();
    render();
  } else if (t.id === 'goal-input') {
    db.settings.goal = clampGoal(parseNum(t.value) ?? db.settings.goal);
    save();
    render();
  } else if (t.id === 'api-key') {
    db.settings.apiKey = t.value.trim();
    usdaCache.clear();
    save();
    toast(db.settings.apiKey ? 'API key saved' : 'Using the demo key');
  }
});

let toastTimer = null;
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

/* ---------- Midnight rollover ---------- */

function checkNewDay() {
  const now = dayKey();
  if (now !== ui.today) {
    ui.today = now;
    if (!sheet.pages.length) render();
  }
}
setInterval(checkNewDay, 20000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkNewDay();
});
window.addEventListener('pageshow', checkNewDay);
window.addEventListener('focus', checkNewDay);

/* ---------- Start ---------- */

render();
loadFoods().catch((err) => console.error('Could not load food list', err));

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) { // test fixture: also allow localhost
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker failed', err));
}
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}
