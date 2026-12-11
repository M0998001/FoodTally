// CSV exports. Unknown values are left blank (never written as 0).
import { NUTRIENTS, entryAmountText, entryNutrients, goalFor, mealTitle, totalsByDay } from './nutrition.js?v=2.0.0';
import { pad } from './util.js?v=2.0.0';

const KG_PER_LB = 0.45359237;

export function csvField(s) {
  s = String(s ?? '');
  // Also guard against spreadsheet formula injection.
  if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const num = (v) => (v == null || !Number.isFinite(v) ? '' : String(Math.round(v * 10) / 10));
const weightIn = (kg, unit) => (unit === 'lb' ? kg / KG_PER_LB : kg);
const NUTRIENT_COLS = NUTRIENTS.map((n) => `${n.k === 'satFat' ? 'saturated_fat' : n.k === 'chol' ? 'cholesterol' : n.k}_${n.unit}`);

export function foodLogCsv(state) {
  const lines = [['date', 'time', 'meal', 'food', 'brand', 'amount', 'quantity', 'unit', 'calories', ...NUTRIENT_COLS, 'calories_entered_by_you'].join(',')];
  for (const e of state.entries) {
    const d = new Date(e.ts);
    const n = entryNutrients(e);
    lines.push([
      e.date, `${pad(d.getHours())}:${pad(d.getMinutes())}`, mealTitle(e.meal), csvField(e.name), csvField(e.brand || ''),
      csvField(entryAmountText(e)), num(e.qty), e.unit, num(n.kcal), ...NUTRIENTS.map((x) => num(n[x.k])),
      e.kcalOverride != null ? 'yes' : 'no',
    ].join(','));
  }
  return lines.join('\n') + '\n';
}

export function dailyTotalsCsv(state) {
  const unit = state.settings.unit;
  const lines = [['date', 'calories', 'calorie_goal', ...NUTRIENT_COLS, 'items_logged', 'partial_nutrients', `weight_${unit}`].join(',')];
  const totals = totalsByDay(state.entries);
  const dates = new Set([...totals.keys(), ...Object.keys(state.weights)]);
  for (const date of [...dates].sort()) {
    const t = totals.get(date);
    const kg = state.weights[date];
    const partial = t ? NUTRIENTS.filter((x) => t.n[x.k] != null && t.n.missing[x.k] > 0).map((x) => x.k).join(' ') : '';
    lines.push([
      date, t ? num(t.n.kcal) : '', goalFor(state.goals, date).kcal,
      ...NUTRIENTS.map((x) => (t ? num(t.n[x.k]) : '')), t ? t.count : 0, partial, kg ? num(weightIn(kg, unit)) : '',
    ].join(','));
  }
  return lines.join('\n') + '\n';
}

export function weightsCsv(state) {
  const unit = state.settings.unit;
  const lines = [`date,weight_${unit}`];
  for (const k of Object.keys(state.weights).sort()) lines.push(`${k},${num(weightIn(state.weights[k], unit))}`);
  return lines.join('\n') + '\n';
}
