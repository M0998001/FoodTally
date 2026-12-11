import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertQty, entryNutrients, goalFor, makeEntry, migrateV1Entry, normalizeGoals, portionFactor, quantityText, setGoalFrom,
  sumNutrients, isPartial, unitsFor, validateQty, validateKcal, cleanNutrients, rollingAverage, totalsByDay,
} from '../../docs/js/nutrition.js';
import { addDays, daysBetween, isDayKey, parseQuantity, dayKey } from '../../docs/js/util.js';

const per100g = (n) => ({ key: 'x', name: 'Test food', source: 'builtin', servingName: '100 g', servingAmount: 100, servingUnit: 'g', n });

test('P1-01: 100 kcal & 10 g protein per 100 g → 250 g logs 250 kcal / 25 g; edit to 50 g → 50 / 5', () => {
  const entry = makeEntry({ item: per100g({ kcal: 100, protein: 10 }), qty: 250, unit: 'g', meal: 'lunch', date: '2026-12-10' });
  let n = entryNutrients(entry);
  assert.equal(n.kcal, 250);
  assert.equal(n.protein, 25);
  entry.qty = 50; // editing the quantity recalculates every nutrient
  n = entryNutrients(entry);
  assert.equal(n.kcal, 50);
  assert.equal(n.protein, 5);
});

test('calorie override stays separate and fixed; other nutrients still scale', () => {
  const entry = makeEntry({ item: per100g({ kcal: 100, protein: 10 }), qty: 100, unit: 'g', meal: 'lunch', date: '2026-12-10', kcalOverride: 150 });
  assert.equal(entryNutrients(entry).kcal, 150);
  entry.qty = 200;
  assert.equal(entryNutrients(entry).kcal, 150);
  assert.equal(entryNutrients(entry).protein, 20);
  entry.kcalOverride = null;
  assert.equal(entryNutrients(entry).kcal, 200);
});

test('P1-02: switching servings ↔ grams repeatedly does not drift calories', () => {
  const item = { servingName: '1 medium', servingAmount: 118, servingUnit: 'g', n: { kcal: 105.02, protein: 1.298 } };
  const ref = { servingName: item.servingName, servingAmount: 118, servingUnit: 'g', n: item.n };
  let qty = 1.37;
  let unit = 'serving';
  const before = portionFactor(ref, qty, unit) * ref.n.kcal;
  for (let i = 0; i < 25; i++) {
    const to = unit === 'serving' ? 'g' : 'serving';
    qty = convertQty(ref, qty, unit, to);
    unit = to;
  }
  const after = portionFactor(ref, qty, unit) * ref.n.kcal;
  assert.ok(Math.abs(after - before) < 1e-9, `${before} vs ${after}`);
});

test('P1-02: a 200 ml drink stays volume-based (no gram option, grams rejected)', () => {
  const ref = { servingName: '1 bottle', servingAmount: 200, servingUnit: 'ml', n: { kcal: 90 } };
  assert.deepEqual(unitsFor(ref), ['serving', 'ml']);
  assert.equal(portionFactor(ref, 200, 'g'), null);
  assert.equal(portionFactor(ref, 100, 'ml'), 0.5);
  assert.equal(convertQty(ref, 1, 'serving', 'g'), null);
  assert.equal(quantityText(150, 'ml', ref), '150 ml');
});

test('fractional portions calculate accurately', () => {
  const e = makeEntry({ item: { servingName: '1 cup', servingAmount: 240, servingUnit: 'ml', n: { kcal: 120, protein: 8 } }, qty: parseQuantity('1 1/3'), unit: 'serving', meal: 'snack', date: '2026-12-10' });
  assert.ok(Math.abs(entryNutrients(e).kcal - 160) < 1e-9);
  assert.ok(Math.abs(entryNutrients(e).protein - 32 / 3) < 1e-9);
});

test('quantity validation rejects negative, non-finite and impossible values', () => {
  for (const bad of [null, NaN, Infinity, -1, 0]) assert.ok(validateQty(bad, 'serving'), String(bad));
  assert.ok(validateQty(5000, 'serving'));
  assert.ok(validateQty(200000, 'g'));
  assert.equal(validateQty(0.25, 'serving'), null);
  assert.equal(validateQty(250, 'g'), null);
  assert.ok(validateKcal(-5));
  assert.ok(validateKcal(null, { required: true }));
  assert.equal(validateKcal(null), null);
  assert.throws(() => makeEntry({ item: per100g({ kcal: 1 }), qty: -2, unit: 'g', meal: 'lunch', date: '2026-12-10' }));
  assert.throws(() => makeEntry({ item: per100g({ kcal: 1 }), qty: 2, unit: 'ml', meal: 'lunch', date: '2026-12-10' }));
});

test('parseQuantity accepts fractions and comma decimals', () => {
  assert.equal(parseQuantity('1/2'), 0.5);
  assert.equal(parseQuantity('1 1/2'), 1.5);
  assert.equal(parseQuantity('1½'), 1.5);
  assert.equal(parseQuantity('¾'), 0.75);
  assert.equal(parseQuantity('2,5'), 2.5);
  assert.equal(parseQuantity('abc'), null);
  assert.equal(parseQuantity('1/0'), null);
  assert.equal(parseQuantity(''), null);
});

test('P1-03: unknown nutrients stay unknown; mixed known/unknown is partial', () => {
  const manual = cleanNutrients({ kcal: 300 });
  const t1 = sumNutrients([manual]);
  assert.equal(t1.kcal, 300);
  assert.equal(t1.protein, null, 'protein must not be reported as a confirmed 0');
  const t2 = sumNutrients([manual, { kcal: 100, protein: 5, fat: 0 }]);
  assert.equal(t2.protein, 5);
  assert.ok(isPartial(t2, 'protein'));
  assert.equal(t2.fat, 0);
  assert.ok(isPartial(t2, 'fat'));
  const t3 = sumNutrients([{ kcal: 10, protein: 0 }, { kcal: 5, protein: 1 }]);
  assert.equal(t3.protein, 1);
  assert.ok(!isPartial(t3, 'protein'));
  assert.equal(cleanNutrients({ kcal: 50, protein: '' }).protein, undefined);
});

test('legacy (version-1) entries keep their original totals', () => {
  const v1 = { id: 'a', ts: Date.parse('2026-12-10T08:00:00'), name: 'Banana', meal: 'breakfast', amount: '2 × 1 medium (118 g)', n: { kcal: 210.04, protein: 2.596 }, manual: false, source: 'builtin' };
  const m = migrateV1Entry(v1);
  assert.equal(m.date, '2026-12-10');
  assert.deepEqual(entryNutrients(m), { kcal: 210.04, protein: 2.596 });
  assert.equal(m.legacy, true);
  const manual = migrateV1Entry({ ...v1, id: 'b', n: { kcal: 150, fat: 4 }, manual: true });
  assert.equal(manual.kcalOverride, 150);
  assert.equal(entryNutrients(manual).kcal, 150);
});

test('P1-04: changing today’s goal does not rewrite earlier goals', () => {
  let goals = normalizeGoals([{ from: '0000-01-01', kcal: 1800 }]);
  goals = setGoalFrom(goals, '2026-12-10', { kcal: 2200 });
  assert.equal(goalFor(goals, '2026-12-09').kcal, 1800);
  assert.equal(goalFor(goals, '2026-12-10').kcal, 2200);
  assert.equal(goalFor(goals, '2027-01-01').kcal, 2200);
  goals = setGoalFrom(goals, '2026-12-10', { protein: 120 });
  assert.equal(goalFor(goals, '2026-12-10').kcal, 2200, 'setting a macro keeps the calorie goal');
  assert.equal(goalFor(goals, '2026-12-10').protein, 120);
  assert.equal(goalFor(goals, '2026-12-09').protein, null);
  assert.equal(goals.length, 2);
});

test('dates: DST transitions and month ends (TZ=America/New_York)', () => {
  assert.equal(addDays('2026-03-07', 1), '2026-03-08');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09'); // spring forward: 23-hour day
  assert.equal(addDays('2026-11-01', 1), '2026-11-02'); // fall back: 25-hour day
  assert.equal(daysBetween('2026-03-01', '2026-03-31'), 30);
  assert.equal(daysBetween('2026-10-25', '2026-11-08'), 14);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.ok(isDayKey('2026-02-28'));
  assert.ok(!isDayKey('2026-02-30'));
  // A timestamp late in the evening stays on its local diary day.
  assert.equal(dayKey(new Date(2026, 2, 8, 23, 59)), '2026-03-08');
});

test('totals per day and rolling averages', () => {
  const a = makeEntry({ item: per100g({ kcal: 100 }), qty: 100, unit: 'g', meal: 'lunch', date: '2026-12-01' });
  const b = makeEntry({ item: per100g({ kcal: 100 }), qty: 300, unit: 'g', meal: 'lunch', date: '2026-12-01' });
  const c = makeEntry({ item: per100g({ kcal: 100 }), qty: 50, unit: 'g', meal: 'lunch', date: '2026-12-03' });
  const totals = totalsByDay([a, b, c]);
  assert.equal(totals.get('2026-12-01').n.kcal, 400);
  assert.equal(totals.get('2026-12-01').count, 2);
  assert.equal(totals.has('2026-12-02'), false, 'a day with no entries is missing, not zero');
  const avg = rollingAverage([{ key: '2026-12-01', value: 100 }, { key: '2026-12-05', value: 200 }, { key: '2026-12-09', value: 300 }], 7);
  assert.equal(avg[1].value, 150);
  assert.equal(avg[2].value, 250);
});
