// Nutrition model: portions, entries, totals and goals. Pure functions, unit-tested in Node.
import { addDays, dayKey, fmtNum, isDayKey, uid } from './util.js?v=2.0.1';

export const MEALS = [
  { id: 'breakfast', title: 'Breakfast', icon: '🌅' },
  { id: 'lunch', title: 'Lunch', icon: '☀️' },
  { id: 'dinner', title: 'Dinner', icon: '🌙' },
  { id: 'snack', title: 'Snacks', icon: '🥕' },
];
export const MEAL_IDS = MEALS.map((m) => m.id);
export const mealTitle = (id) => (MEALS.find((m) => m.id === id) || MEALS[3]).title;

export const NUTRIENTS = [
  { k: 'protein', name: 'Protein', unit: 'g' },
  { k: 'carbs', name: 'Carbohydrates', unit: 'g' },
  { k: 'sugar', name: 'Sugar', unit: 'g', sub: true },
  { k: 'fiber', name: 'Fiber', unit: 'g', sub: true },
  { k: 'fat', name: 'Fat', unit: 'g' },
  { k: 'satFat', name: 'Saturated fat', unit: 'g', sub: true },
  { k: 'sodium', name: 'Sodium', unit: 'mg' },
  { k: 'chol', name: 'Cholesterol', unit: 'mg' },
  { k: 'addedSugar', name: 'Added sugar', unit: 'g', sub: true },
  { k: 'transFat', name: 'Trans fat', unit: 'g', sub: true },
  { k: 'potassium', name: 'Potassium', unit: 'mg' },
  { k: 'calcium', name: 'Calcium', unit: 'mg' },
  { k: 'iron', name: 'Iron', unit: 'mg' },
  { k: 'magnesium', name: 'Magnesium', unit: 'mg' },
  { k: 'vitC', name: 'Vitamin C', unit: 'mg' },
  { k: 'vitD', name: 'Vitamin D', unit: 'µg' },
  { k: 'vitB12', name: 'Vitamin B12', unit: 'µg' },
  { k: 'alcohol', name: 'Alcohol', unit: 'g' },
  { k: 'caffeine', name: 'Caffeine', unit: 'mg' },
];
export const NUTRIENT_KEYS = ['kcal', ...NUTRIENTS.map((n) => n.k)];

export const LIMITS = { kcal: 20000, nutrient: 100000, servings: 1000, mass: 100000 };

/** Keeps only valid, non-negative numbers. A missing nutrient stays missing (unknown), never 0. */
export function cleanNutrients(n) {
  if (!n || typeof n !== 'object') return null;
  if (n.kcal == null || n.kcal === '') return null;
  if (!['number', 'string'].includes(typeof n.kcal) || String(n.kcal).trim() === '') return null;
  const kcal = Number(n.kcal);
  if (!Number.isFinite(kcal) || kcal < 0 || kcal > LIMITS.kcal * 10) return null;
  const out = { kcal };
  for (const { k } of NUTRIENTS) {
    if (n[k] == null || !['number', 'string'].includes(typeof n[k]) || String(n[k]).trim() === '') continue;
    const v = Number(n[k]);
    if (Number.isFinite(v) && v >= 0 && v <= LIMITS.nutrient) out[k] = v;
  }
  return out;
}

export function scaleN(n, factor) {
  const out = { kcal: (n.kcal || 0) * factor };
  for (const { k } of NUTRIENTS) if (n[k] != null) out[k] = n[k] * factor;
  return out;
}

/* ---------------- Servings and units ----------------
   A food "reference" describes one serving: its name ("1 medium"), optionally its size in grams OR
   millilitres, and the nutrition for that one serving. Mass and volume are never converted into
   each other, because that would need the food's density. */

export function normalizeRef(src) {
  const n = cleanNutrients(src && src.n);
  if (!n) return null;
  const amount = Number(src.servingAmount);
  const unit = src.servingUnit === 'g' || src.servingUnit === 'ml' ? src.servingUnit : null;
  const hasSize = unit && Number.isFinite(amount) && amount > 0;
  return {
    servingName: String(src.servingName || '').trim() || '1 serving',
    servingAmount: hasSize ? amount : null,
    servingUnit: hasSize ? unit : null,
    n,
    ...(src.provenance && typeof src.provenance === 'object' ? { provenance: Object.fromEntries(
      ['fdcId', 'dataType', 'gtin', 'publicationDate', 'marketCountry', 'basis', 'quality']
        .filter((k) => ['string', 'number'].includes(typeof src.provenance[k]))
        .map((k) => [k, String(src.provenance[k])])
    ) } : {}),
  };
}

export function servingLabel(ref) {
  const name = ref.servingName || '1 serving';
  if (!ref.servingAmount || !ref.servingUnit) return name;
  if (/\d\s*(g|ml)\b/i.test(name)) return name; // already says e.g. "100 g"
  return `${name} (${fmtNum(ref.servingAmount)} ${ref.servingUnit})`;
}

/** Units a portion can be entered in: always servings, plus g or ml when the serving size is known. */
export function unitsFor(ref) {
  return ref.servingAmount && ref.servingUnit ? ['serving', ref.servingUnit] : ['serving'];
}

/** How many servings a quantity represents, or null if the unit doesn't apply to this food. */
export function portionFactor(ref, qty, unit) {
  if (!(typeof qty === 'number' && Number.isFinite(qty) && qty > 0)) return null;
  if (unit === 'serving') return qty;
  if (ref.servingAmount && unit === ref.servingUnit) return qty / ref.servingAmount;
  return null;
}

/** Converts a quantity between units at full precision (no rounding). */
export function convertQty(ref, qty, from, to) {
  if (from === to) return qty;
  const servings = portionFactor(ref, qty, from);
  if (servings == null) return null;
  if (to === 'serving') return servings;
  if (ref.servingAmount && to === ref.servingUnit) return servings * ref.servingAmount;
  return null;
}

export function validateQty(qty, unit) {
  if (qty == null || !Number.isFinite(qty)) return 'Enter an amount, like 1, 1.5 or 1/2.';
  if (qty <= 0) return 'The amount must be more than zero.';
  if (unit === 'serving' && qty > LIMITS.servings) return `That’s more than ${LIMITS.servings} servings.`;
  if (unit !== 'serving' && qty > LIMITS.mass) return `That’s more than ${fmtNum(LIMITS.mass, 0)} ${unit}.`;
  return null;
}

export function validateKcal(v, { required = false } = {}) {
  if (v == null) return required ? 'Enter the calories.' : null;
  if (!Number.isFinite(v) || v < 0) return 'Calories can’t be negative.';
  if (v > LIMITS.kcal) return `That’s more than ${fmtNum(LIMITS.kcal, 0)} kcal.`;
  return null;
}

const FRACTIONS = [[0.25, '¼'], [0.5, '½'], [0.75, '¾'], [1 / 3, '⅓'], [2 / 3, '⅔']];

/** "1½", "¼", "2.4" — friendly display of a serving count. */
export function fmtServings(q) {
  const whole = Math.floor(q + 1e-9);
  const frac = q - whole;
  for (const [v, sym] of FRACTIONS) {
    if (Math.abs(frac - v) < 0.005) return (whole ? String(whole) : '') + sym;
  }
  return fmtNum(q, 2);
}

export function quantityText(qty, unit, ref) {
  if (unit === 'serving') return qty === 1 ? servingLabel(ref) : `${fmtServings(qty)} × ${servingLabel(ref)}`;
  return `${fmtNum(qty, qty < 10 ? 1 : 0)} ${unit}`;
}

/* ---------------- Entries ----------------
   An entry stores the food's reference serving (a snapshot), the quantity and unit eaten, and an
   optional calorie override. Final nutrition is always calculated from these, so editing the
   quantity recalculates every known nutrient. */

export function makeEntry({ item, qty, unit, meal, date, kcalOverride = null, ts = Date.now(), id = uid() }) {
  const ref = normalizeRef(item);
  if (!ref) throw new Error('Food has no valid nutrition data');
  if (portionFactor(ref, qty, unit) == null) throw new Error('Invalid quantity or unit');
  if (!isDayKey(date)) throw new Error('Invalid date');
  return {
    id,
    date,
    ts,
    meal: MEAL_IDS.includes(meal) ? meal : 'snack',
    name: String(item.name || 'Food').trim() || 'Food',
    brand: item.brand ? String(item.brand) : null,
    source: item.source || 'custom',
    foodKey: item.key || null,
    ref,
    qty,
    unit,
    kcalOverride: kcalOverride == null ? null : Number(kcalOverride),
  };
}

export function entryNutrients(e) {
  const factor = portionFactor(e.ref, e.qty, e.unit);
  const n = scaleN(e.ref.n, factor == null ? 0 : factor);
  if (e.kcalOverride != null) n.kcal = e.kcalOverride;
  return n;
}

export function entryAmountText(e) {
  return quantityText(e.qty, e.unit, e.ref);
}

/** A loggable food built from a past entry (for Recent and "log again"). */
export function itemFromEntry(e) {
  return {
    key: 'recent:' + (e.foodKey || e.name.toLowerCase() + '|' + e.ref.servingName),
    name: e.name,
    brand: e.brand,
    source: e.source,
    servingName: e.ref.servingName,
    servingAmount: e.ref.servingAmount,
    servingUnit: e.ref.servingUnit,
    n: e.ref.n,
    ...(e.ref.provenance ? { provenance: e.ref.provenance } : {}),
    last: { qty: e.qty, unit: e.unit, kcalOverride: e.kcalOverride },
  };
}

/** Converts a version-1 log entry. Its exact portion can't be reconstructed, so the stored totals
    become a one-serving snapshot: the entry keeps exactly the same calories and nutrients. */
export function migrateV1Entry(e) {
  const n = cleanNutrients(e && e.n);
  if (!n || !Number.isFinite(e.ts)) return null;
  return {
    id: String(e.id || uid()),
    date: dayKey(e.ts),
    ts: e.ts,
    meal: MEAL_IDS.includes(e.meal) ? e.meal : 'snack',
    name: String(e.name || 'Food'),
    brand: e.source === 'usda' && e.detail && e.detail !== 'Generic (USDA)' ? String(e.detail) : null,
    source: ['builtin', 'usda', 'custom', 'recent'].includes(e.source) ? e.source : 'custom',
    foodKey: null,
    ref: { servingName: String(e.amount || '1 serving'), servingAmount: null, servingUnit: null, n },
    qty: 1,
    unit: 'serving',
    kcalOverride: e.manual ? n.kcal : null,
    legacy: true,
  };
}

/* ---------------- Totals ----------------
   Each nutrient total records how many entries had no value for it. All missing → null (unknown,
   shown as "—"); some missing → a partial total that is labelled as such. */

export function sumNutrients(list) {
  const out = { kcal: 0, count: list.length, missing: {} };
  for (const n of list) out.kcal += n.kcal || 0;
  for (const { k } of NUTRIENTS) {
    let sum = 0;
    let missing = 0;
    for (const n of list) {
      if (n[k] == null) missing += 1;
      else sum += n[k];
    }
    out.missing[k] = missing;
    out[k] = list.length && missing === list.length ? null : list.length ? sum : null;
  }
  return out;
}

export const isPartial = (totals, k) => totals[k] != null && totals.missing[k] > 0;

export function totalsByDay(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (!groups.has(e.date)) groups.set(e.date, []);
    groups.get(e.date).push(entryNutrients(e));
  }
  const out = new Map();
  for (const [date, list] of groups) out.set(date, { date, n: sumNutrients(list), count: list.length });
  return out;
}

/* ---------------- Goals ----------------
   Goals are stored with the date they take effect. Changing a goal adds a new record from that day
   on, so earlier days keep the goal that applied to them. */

export const DEFAULT_GOAL = { from: '0000-01-01', kcal: 2000, protein: null, carbs: null, fat: null };

export function normalizeGoals(goals) {
  const list = (Array.isArray(goals) ? goals : [])
    .map((g) => ({
      from: g && (g.from === DEFAULT_GOAL.from || isDayKey(g.from)) ? g.from : null,
      kcal: clampGoal(g && g.kcal),
      protein: macroTarget(g && g.protein),
      carbs: macroTarget(g && g.carbs),
      fat: macroTarget(g && g.fat),
    }))
    .filter((g) => g.from)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const dedup = [];
  for (const g of list) {
    if (dedup.length && dedup[dedup.length - 1].from === g.from) dedup[dedup.length - 1] = g;
    else dedup.push(g);
  }
  return dedup.length ? dedup : [{ ...DEFAULT_GOAL }];
}

export function clampGoal(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(10000, Math.max(500, n)) : 2000;
}

function macroTarget(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 2000 ? Math.round(n) : null;
}

export function goalFor(goals, date) {
  let found = null;
  for (const g of goals) if (g.from <= date) found = g;
  return found || goals[0] || DEFAULT_GOAL;
}

/** Sets the goal that applies from `date` onward; earlier records are untouched. */
export function setGoalFrom(goals, date, values) {
  const current = goalFor(goals, date);
  const next = { ...current, ...values, from: date };
  return normalizeGoals(goals.filter((g) => g.from !== date).concat([next]));
}

/* ---------------- Averages ---------------- */

/** Average of the values within the trailing `windowDays` calendar days (inclusive) of each point. */
export function rollingAverage(points, windowDays = 7) {
  return points.map((p) => {
    const from = addDays(p.key, -(windowDays - 1));
    const inWindow = points.filter((x) => x.key >= from && x.key <= p.key);
    return { key: p.key, value: inWindow.reduce((s, x) => s + x.value, 0) / inWindow.length };
  });
}
