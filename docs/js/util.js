// Small shared helpers: dates, numbers, text. No DOM access here, so it can be unit-tested in Node.

export const pad = (n) => String(n).padStart(2, '0');

/* ---------------- Dates ----------------
   A "day key" is a local calendar date string "YYYY-MM-DD". Diary dates are stored this way so
   they never shift with time zones or daylight-saving changes. */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dayKey(d = new Date()) {
  d = new Date(d);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isDayKey(s) {
  const m = DAY_RE.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

export function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Adds calendar days. Uses local dates, so DST transitions don't skip or repeat a day. */
export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

/** Whole calendar days from a to b (b - a). Rounds away the 23/25-hour DST days. */
export function daysBetween(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}

export function monthKey(key) {
  return key.slice(0, 7);
}

export function addMonths(key, n) {
  const d = parseDay(key);
  return dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

/* ---------------- Numbers ---------------- */

const NF = [0, 1, 2].map((digits) => new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }));
const NF_SIGNED = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'always' });

export const fmtKcal = (v) => NF[0].format(Math.round(v || 0));
export const fmtNum = (v, maxDigits = 1) => NF[Math.max(0, Math.min(2, maxDigits))].format(v);
export const fmtSigned = (v) => NF_SIGNED.format(Math.abs(v) < 0.05 ? 0 : v);

/** Plain text for an editable number field: no grouping, at most `digits` decimals, no trailing zeros. */
export function plainNumber(v, digits = 2) {
  if (!Number.isFinite(v)) return '';
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  return String(r);
}

/** Parses a typed number. Accepts "," as decimal separator. Returns null if blank or invalid. */
export function parseNumber(text) {
  if (text == null) return null;
  const s = String(text).trim().replace(',', '.');
  if (!s) return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

const UNICODE_FRACTIONS = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

/** Parses a quantity: "2", "1.5", "1,5", "1/2", "1 1/2", "1½", "½". Returns null if invalid. */
export function parseQuantity(text) {
  if (text == null) return null;
  let s = String(text).trim();
  if (!s) return null;
  let extra = 0;
  const last = s.slice(-1);
  if (UNICODE_FRACTIONS[last] != null) {
    extra = UNICODE_FRACTIONS[last];
    s = s.slice(0, -1).trim();
    if (!s) return extra;
  }
  let m = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (m) {
    const den = Number(m[3]);
    return den ? Number(m[1]) + Number(m[2]) / den + extra : null;
  }
  m = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (m) {
    const den = Number(m[2]);
    return den ? Number(m[1]) / den + extra : null;
  }
  const v = parseNumber(s);
  return v == null ? null : v + extra;
}

/* ---------------- Text ---------------- */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

let counter = 0;
export function uid() {
  counter = (counter + 1) % 1679616;
  const rand = typeof crypto !== 'undefined' && crypto.getRandomValues
    ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return Date.now().toString(36) + counter.toString(36).padStart(4, '0') + rand;
}

export function deepClone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}
