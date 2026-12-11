// Lightweight SVG charts (no library, works offline).
import { addDays, daysBetween, esc, fmtNum, parseDay } from './util.js?v=2.0.1';

const shortDate = (key) => parseDay(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function niceStep(range, count) {
  const raw = Math.max(range, 1e-6) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
}

const compact = (v) => (v >= 1000 ? fmtNum(v / 1000, 1) + 'k' : fmtNum(v, 0));

function xLabels(startKey, endKey, x0, x1, y) {
  const n = daysBetween(startKey, endKey);
  let s = `<text x="${x0}" y="${y}" class="axis">${esc(shortDate(startKey))}</text>`;
  if (n >= 4) s += `<text x="${(x0 + x1) / 2}" y="${y}" class="axis" text-anchor="middle">${esc(shortDate(addDays(startKey, Math.round(n / 2))))}</text>`;
  if (n >= 1) s += `<text x="${x1}" y="${y}" class="axis" text-anchor="end">${esc(shortDate(endKey))}</text>`;
  return s;
}

/**
 * Daily calorie bars. Days with no entries have no bar (a gap); days logged as zero get a thin
 * baseline mark. `goalFor(key)` draws the goal that applied on each day.
 */
export function calorieChart({ totals, startKey, endKey, goalFor, average = null, label = 'Daily calories' }) {
  const W = 340, H = 200, L = 34, R = 6, T = 16, B = 22;
  const n = Math.max(1, daysBetween(startKey, endKey) + 1);
  const slot = (W - L - R) / n;
  const bw = Math.max(1.2, Math.min(slot * 0.72, 26));
  let maxGoal = 0;
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 60))) maxGoal = Math.max(maxGoal, goalFor(addDays(startKey, i)));
  maxGoal = Math.max(maxGoal, goalFor(endKey));
  const maxV = Math.max(maxGoal, ...totals.map((t) => t.kcal), 1) * 1.08;
  const step = niceStep(maxV, 4);
  const top = Math.ceil(maxV / step) * step;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const xc = (key) => L + (daysBetween(startKey, key) + 0.5) * slot;

  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(label)}">`;
  for (let i = 0; i * step <= top + 1e-9; i++) {
    const v = i * step;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/>`;
    s += `<text x="${L - 5}" y="${(y(v) + 3.5).toFixed(1)}" class="axis" text-anchor="end">${compact(v)}</text>`;
  }
  for (const t of totals) {
    const x = (xc(t.key) - bw / 2).toFixed(1);
    if (t.kcal <= 0) {
      s += `<rect x="${x}" y="${(y(0) - 1.5).toFixed(1)}" width="${bw.toFixed(1)}" height="1.5" class="bar zero"/>`;
      continue;
    }
    const cls = average ? 'bar faded' : t.kcal > goalFor(t.key) ? 'bar over' : 'bar';
    s += `<rect x="${x}" y="${y(t.kcal).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y(0) - y(t.kcal)).toFixed(1)}" rx="${Math.min(3, bw / 2).toFixed(1)}" class="${cls}"/>`;
  }
  if (average && average.length) {
    s += `<path d="${average.map((p, i) => `${i ? 'L' : 'M'}${xc(p.key).toFixed(1)},${y(p.value).toFixed(1)}`).join('')}" class="avg-line"/>`;
  }
  // Goal line (stepped if the goal changed during the period).
  let gPrev = goalFor(startKey);
  let d = `M${L},${y(gPrev).toFixed(1)}`;
  const stride = n > 400 ? Math.ceil(n / 200) : 1; // keep very long ranges light
  for (let i = stride; i < n; i += stride) {
    const g = goalFor(addDays(startKey, i));
    if (g !== gPrev) {
      const xi = (L + i * slot).toFixed(1);
      d += `L${xi},${y(gPrev).toFixed(1)}L${xi},${y(g).toFixed(1)}`;
      gPrev = g;
    }
  }
  d += `L${W - R},${y(gPrev).toFixed(1)}`;
  s += `<path d="${d}" class="goal-line"/>`;
  s += `<text x="${W - R}" y="${(y(goalFor(endKey)) - 4).toFixed(1)}" class="axis" text-anchor="end">Goal</text>`;
  s += xLabels(startKey, endKey, L, W - R, H - 4);
  return s + '</svg>';
}

/** Weigh-ins as dots, the 7-day rolling average as a line, and an optional goal-weight line. */
export function weightChart({ points, average, goal = null, label = 'Weight' }) {
  const W = 340, H = 200, L = 38, R = 10, T = 14, B = 22;
  const values = points.map((p) => p.value).concat(goal != null ? [goal] : []);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const padding = Math.max((hi - lo) * 0.12, 1);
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

  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(label)}">`;
  for (let i = 0; lo + i * step <= hi + 1e-9; i++) {
    const v = lo + i * step;
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/>`;
    s += `<text x="${L - 5}" y="${(y(v) + 3.5).toFixed(1)}" class="axis" text-anchor="end">${fmtNum(v, step < 1 ? 1 : 0)}</text>`;
  }
  if (goal != null) {
    s += `<line x1="${L}" x2="${W - R}" y1="${y(goal).toFixed(1)}" y2="${y(goal).toFixed(1)}" class="goal-line"/>`;
    s += `<text x="${W - R}" y="${(y(goal) - 4).toFixed(1)}" class="axis" text-anchor="end">Goal</text>`;
  }
  for (const p of points) s += `<circle cx="${x(p.key).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="${points.length > 60 ? 2 : 3}" class="weight-dot"/>`;
  if (average && average.length > 1) {
    s += `<path d="${average.map((p, i) => `${i ? 'L' : 'M'}${x(p.key).toFixed(1)},${y(p.value).toFixed(1)}`).join('')}" class="weight-line"/>`;
  }
  s += xLabels(start, end, L, W - R, H - 4);
  return s + '</svg>';
}
