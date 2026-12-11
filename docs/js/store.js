// Persistent storage: IndexedDB (localStorage fallback), schema validation, migration from the
// version-1 web app, recovery snapshots and backup files. Writes either succeed or throw.
import {
  DEFAULT_GOAL, MEAL_IDS, cleanNutrients, clampGoal, migrateV1Entry, normalizeGoals, normalizeRef, unitsFor, validateQty,
} from './nutrition.js?v=2.0.1';
import { dayKey, deepClone, isDayKey, uid } from './util.js?v=2.0.1';

export const SCHEMA = 2;
export const LEGACY_KEY = 'foodtally.v1'; // version-1 data; read for migration, never modified
const LOCAL_PREFIX = 'foodtally.v2.';
const DB_NAME = 'foodtally';
const DB_STORE = 'kv';
const MAX_SNAPSHOTS = 5;
const DAILY_SNAPSHOT_MS = 20 * 3600 * 1000;

export class DataError extends Error {
  constructor(message, { raw = null, source = 'state' } = {}) {
    super(message);
    this.name = 'DataError';
    this.raw = raw;
    this.source = source;
  }
}

export class SaveError extends Error {
  constructor(cause) {
    const quota = cause && (cause.name === 'QuotaExceededError' || /quota/i.test(cause.message || ''));
    super(quota
      ? 'Your phone’s storage for FoodTally is full, so this wasn’t saved. Free up space or back up and erase old data, then try again.'
      : 'This couldn’t be saved. Nothing was changed. Please try again.');
    this.name = 'SaveError';
    this.cause = cause;
    this.quota = !!quota;
  }
}

/* ---------------- Schema ---------------- */

export function defaultState(now = Date.now()) {
  return {
    schema: SCHEMA,
    entries: [],
    weights: {},
    customFoods: [],
    favorites: [],
    goals: [{ ...DEFAULT_GOAL }],
    goalWeightKg: null,
    settings: { unit: 'lb', trackWeight: true, online: true, apiKey: '', hideInstallHint: false },
    meta: { createdAt: now, lastBackupAt: null, migratedFromV1At: null, legacyImported: [], quarantine: [] },
  };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function normalizeFoodLike(f) {
  if (!isObj(f)) return null;
  const ref = normalizeRef(f);
  if (!ref || !String(f.name || '').trim()) return null;
  return { name: String(f.name).trim(), brand: f.brand ? String(f.brand) : null, ...ref };
}

export function normalizeEntry(e) {
  if (!isObj(e)) return null;
  const ref = normalizeRef(e.ref);
  if (!ref || !isDayKey(e.date) || !Number.isFinite(e.ts)) return null;
  const unit = unitsFor(ref).includes(e.unit) ? e.unit : null;
  const qty = Number(e.qty);
  if (!unit || validateQty(qty, unit)) return null;
  const override = e.kcalOverride == null ? null : Number(e.kcalOverride);
  if (override != null && !(Number.isFinite(override) && override >= 0)) return null;
  const out = {
    id: String(e.id || uid()),
    date: e.date,
    ts: e.ts,
    meal: MEAL_IDS.includes(e.meal) ? e.meal : 'snack',
    name: String(e.name || 'Food'),
    brand: e.brand ? String(e.brand) : null,
    source: ['builtin', 'usda', 'custom', 'recent'].includes(e.source) ? e.source : 'custom',
    foodKey: e.foodKey ? String(e.foodKey) : null,
    ref,
    qty,
    unit,
    kcalOverride: override,
  };
  if (e.legacy) out.legacy = true;
  return out;
}

/** Validates and cleans a stored state. Throws DataError if the structure is unusable.
    Individual invalid records are kept aside in meta.quarantine instead of being dropped. */
export function normalizeState(raw) {
  if (!isObj(raw) || raw.schema !== SCHEMA || !Array.isArray(raw.entries)) {
    throw new DataError('Saved data is not in a format FoodTally understands.', { raw });
  }
  const base = defaultState(raw.meta && raw.meta.createdAt);
  const quarantine = Array.isArray(raw.meta && raw.meta.quarantine) ? raw.meta.quarantine.slice() : [];
  const ids = new Set();
  const entries = [];
  for (const e of raw.entries) {
    const n = normalizeEntry(e);
    if (!n) {
      quarantine.push({ kind: 'entry', value: e });
      continue;
    }
    if (ids.has(n.id)) n.id = uid(); // never allow duplicate IDs
    ids.add(n.id);
    entries.push(n);
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts - b.ts));

  const weights = {};
  if (isObj(raw.weights)) {
    for (const [k, v] of Object.entries(raw.weights)) {
      if (isDayKey(k) && Number.isFinite(v) && v > 0 && v < 700) weights[k] = v;
      else quarantine.push({ kind: 'weight', key: k, value: v });
    }
  }

  const customFoods = [];
  const foodIds = new Set();
  for (const f of Array.isArray(raw.customFoods) ? raw.customFoods : []) {
    const food = normalizeFoodLike(f);
    if (!food) {
      quarantine.push({ kind: 'customFood', value: f });
      continue;
    }
    let id = String(f.id || uid());
    if (foodIds.has(id)) id = uid();
    foodIds.add(id);
    customFoods.push({ id, ...food, createdAt: Number(f.createdAt) || Date.now(), updatedAt: Number(f.updatedAt) || Date.now() });
  }

  const favorites = [];
  const favKeys = new Set();
  for (const f of Array.isArray(raw.favorites) ? raw.favorites : []) {
    const food = normalizeFoodLike(f);
    if (!food || !f.key || favKeys.has(String(f.key))) continue;
    favKeys.add(String(f.key));
    favorites.push({ key: String(f.key), source: f.source || 'custom', ...food });
  }

  const s = isObj(raw.settings) ? raw.settings : {};
  const settings = {
    unit: s.unit === 'kg' ? 'kg' : 'lb',
    trackWeight: s.trackWeight !== false,
    online: s.online !== false,
    apiKey: String(s.apiKey || '').trim(),
    hideInstallHint: !!s.hideInstallHint,
  };
  const goalWeight = Number(raw.goalWeightKg);
  const meta = isObj(raw.meta) ? raw.meta : {};
  return {
    schema: SCHEMA,
    entries,
    weights,
    customFoods,
    favorites,
    goals: normalizeGoals(raw.goals),
    goalWeightKg: Number.isFinite(goalWeight) && goalWeight > 0 && goalWeight < 700 ? goalWeight : null,
    settings,
    meta: {
      createdAt: Number(meta.createdAt) || base.meta.createdAt,
      lastBackupAt: Number(meta.lastBackupAt) || null,
      migratedFromV1At: Number(meta.migratedFromV1At) || null,
      legacyImported: Array.isArray(meta.legacyImported) ? meta.legacyImported.map(String) : [],
      quarantine,
    },
  };
}

/** Converts version-1 data ({ version: 1, entries, weights, customFoods, settings }). */
export function migrateV1(v1, now = Date.now()) {
  if (!isObj(v1) || !Array.isArray(v1.entries)) throw new DataError('Not version-1 FoodTally data.', { raw: v1, source: 'v1' });
  const state = defaultState(now);
  const quarantine = [];
  for (const e of v1.entries) {
    const m = migrateV1Entry(e);
    if (m) state.entries.push(m);
    else quarantine.push({ kind: 'v1entry', value: e });
  }
  if (isObj(v1.weights)) {
    for (const [k, v] of Object.entries(v1.weights)) if (isDayKey(k) && Number.isFinite(v) && v > 0) state.weights[k] = v;
  }
  for (const f of Array.isArray(v1.customFoods) ? v1.customFoods : []) {
    const n = cleanNutrients(f && f.n);
    if (!n || !f.name) continue;
    state.customFoods.push({
      id: String(f.id || uid()), name: String(f.name), brand: null, servingName: String(f.serving || '1 serving'),
      servingAmount: null, servingUnit: null, n, createdAt: now, updatedAt: now,
    });
  }
  const s = isObj(v1.settings) ? v1.settings : {};
  // Version 1 kept a single goal; it is the only known goal, so it applies to all earlier days.
  state.goals = [{ ...DEFAULT_GOAL, kcal: clampGoal(s.goal) }];
  Object.assign(state.settings, {
    unit: s.unit === 'kg' ? 'kg' : 'lb', trackWeight: s.trackWeight !== false, online: s.online !== false,
    apiKey: String(s.apiKey || ''), hideInstallHint: !!s.hideInstallHint,
  });
  state.meta.migratedFromV1At = now;
  state.meta.legacyImported = v1.entries.map((e) => String(e && e.id)).filter(Boolean);
  state.meta.quarantine = quarantine;
  return normalizeState(state);
}

/** Adds version-1 entries that were logged after the first migration (e.g. in an old open window). */
export function mergeNewLegacy(state, v1) {
  if (!isObj(v1) || !Array.isArray(v1.entries)) return { state, added: 0 };
  const imported = new Set(state.meta.legacyImported);
  const have = new Set(state.entries.map((e) => e.id));
  const fresh = v1.entries.filter((e) => e && e.id && !imported.has(String(e.id)) && !have.has(String(e.id)));
  if (!fresh.length) return { state, added: 0 };
  const next = deepClone(state);
  for (const e of fresh) {
    const m = migrateV1Entry(e);
    if (m) next.entries.push(m);
    next.meta.legacyImported.push(String(e.id));
  }
  return { state: normalizeState(next), added: fresh.length };
}

export function summarize(state) {
  const dates = state.entries.map((e) => e.date).sort();
  return {
    entries: state.entries.length,
    weights: Object.keys(state.weights).length,
    customFoods: state.customFoods.length,
    firstDate: dates[0] || null,
    lastDate: dates[dates.length - 1] || null,
  };
}

/* ---------------- Backups ---------------- */

export function makeBackup(state, build) {
  return JSON.stringify({ app: 'FoodTally', format: SCHEMA, build, exportedAt: new Date().toISOString(), data: state });
}

/** Parses and validates a backup file (version 2, or a version-1 backup). Throws with a reason. */
export function parseBackup(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new DataError('This file isn’t a FoodTally backup (it isn’t valid JSON).');
  }
  let state;
  let format;
  if (isObj(obj) && obj.app === 'FoodTally' && obj.format === SCHEMA) {
    state = normalizeState(obj.data);
    format = 2;
  } else if (isObj(obj) && obj.schema === SCHEMA) {
    state = normalizeState(obj);
    format = 2;
  } else if (isObj(obj) && Array.isArray(obj.entries) && (obj.version === 1 || obj.entries.every((e) => e && e.n))) {
    state = migrateV1(obj);
    format = 1;
  } else {
    throw new DataError('This file isn’t a FoodTally backup.');
  }
  return { state, info: { format, exportedAt: (isObj(obj) && obj.exportedAt) || null, ...summarize(state) } };
}

/* ---------------- Storage backends ---------------- */

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

class IdbBackend {
  constructor(idb) {
    this.idb = idb;
    this.db = null;
    this.kind = 'IndexedDB';
  }
  async open() {
    if (this.db) return this.db;
    const req = this.idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    this.db = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Storage is blocked by another FoodTally window.'));
    });
    this.db.onclose = () => {
      this.db = null;
    };
    this.db.onversionchange = () => {
      this.db.close();
      this.db = null;
    };
    return this.db;
  }
  async tx(mode, fn) {
    for (let attempt = 0; ; attempt++) {
      try {
        const db = await this.open();
        const tx = db.transaction(DB_STORE, mode);
        const result = fn(tx.objectStore(DB_STORE));
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
        });
        const isRequest = typeof IDBRequest !== 'undefined' && result instanceof IDBRequest;
        return isRequest ? result.result : result;
      } catch (err) {
        // iOS can close the connection while the app is in the background; reopen once.
        if (attempt === 0 && err && (err.name === 'InvalidStateError' || /closing|closed/i.test(err.message || ''))) {
          this.db = null;
          continue;
        }
        throw err;
      }
    }
  }
  get(key) {
    return this.tx('readonly', (s) => s.get(key));
  }
  put(key, value) {
    return this.tx('readwrite', (s) => {
      s.put(value, key);
    });
  }
  delete(key) {
    return this.tx('readwrite', (s) => {
      s.delete(key);
    });
  }
}

class LocalBackend {
  constructor(ls) {
    this.ls = ls;
    this.kind = 'localStorage';
  }
  async open() {}
  async get(key) {
    const raw = this.ls.getItem(LOCAL_PREFIX + key);
    if (raw == null) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      throw new DataError('Saved data is damaged.', { raw });
    }
  }
  async put(key, value) {
    this.ls.setItem(LOCAL_PREFIX + key, JSON.stringify(value));
  }
  async delete(key) {
    this.ls.removeItem(LOCAL_PREFIX + key);
  }
}

/* ---------------- Store ---------------- */

export class Store {
  constructor({ indexedDB = globalThis.indexedDB, localStorage = safeLocalStorage(), now = () => Date.now() } = {}) {
    this.idb = indexedDB;
    this.ls = localStorage;
    this.now = now;
    this.backend = null;
    this.current = null;
    this.lastSnapshotAt = 0;
  }

  async init() {
    if (this.idb) {
      try {
        const b = new IdbBackend(this.idb);
        await b.open();
        this.backend = b;
        return;
      } catch (err) {
        console.warn('IndexedDB unavailable, using localStorage', err);
      }
    }
    if (this.ls) {
      this.backend = new LocalBackend(this.ls);
      return;
    }
    throw new Error('This browser doesn’t allow FoodTally to store data.');
  }

  get kind() {
    return this.backend ? this.backend.kind : 'none';
  }

  /** Loads saved data. Never overwrites unreadable data: throws DataError instead. */
  async load() {
    if (!this.backend) await this.init();
    let raw;
    try {
      raw = await this.backend.get('state');
    } catch (err) {
      if (err instanceof DataError) throw err;
      throw new DataError('Saved data couldn’t be read.', { raw: null });
    }
    const snapshots = (await this.backend.get('snapshots').catch(() => null)) || [];
    this.lastSnapshotAt = snapshots.length ? snapshots[0].at : 0;

    const legacyRaw = this.ls ? this.ls.getItem(LEGACY_KEY) : null;
    if (raw !== undefined && raw !== null) {
      let state;
      try {
        state = normalizeState(raw);
      } catch (err) {
        throw new DataError(err.message, { raw, source: 'state' });
      }
      this.current = state;
      if (legacyRaw) {
        try {
          const { state: merged, added } = mergeNewLegacy(state, JSON.parse(legacyRaw));
          if (added) {
            await this.commit(merged);
            return { state: merged, status: 'loaded', notes: [`Added ${added} entries from the previous version.`] };
          }
        } catch (err) {
          console.warn('Could not check version-1 data for new entries', err);
        }
      }
      return { state, status: 'loaded', notes: [] };
    }

    if (legacyRaw) {
      let v1;
      try {
        v1 = JSON.parse(legacyRaw);
      } catch {
        throw new DataError('Your data from the previous version is damaged and couldn’t be read.', { raw: legacyRaw, source: 'v1' });
      }
      const state = migrateV1(v1, this.now());
      await this.backend.put('state', state); // version-1 data stays untouched under its own key
      this.current = state;
      return { state, status: 'migrated', notes: [`Moved ${state.entries.length} entries from the previous version.`] };
    }

    const state = defaultState(this.now());
    this.current = state;
    return { state, status: 'fresh', notes: [] };
  }

  /** Writes the new state. Resolves only after it is durably stored; throws SaveError otherwise.
      Once a day (and before risky operations) the previous state is kept as a snapshot. */
  async commit(next, { snapshotReason = null } = {}) {
    const due = this.current && this.now() - this.lastSnapshotAt > DAILY_SNAPSHOT_MS;
    if (this.current && (snapshotReason || due)) {
      try {
        await this.addSnapshot(snapshotReason || 'Daily', this.current);
      } catch (err) {
        if (snapshotReason) throw new SaveError(err); // a requested safety copy must succeed
        console.warn('Daily snapshot failed', err);
      }
    }
    try {
      await this.backend.put('state', next);
    } catch (err) {
      throw new SaveError(err);
    }
    this.current = next;
  }

  async addSnapshot(reason, state) {
    const list = (await this.backend.get('snapshots').catch(() => null)) || [];
    const max = this.backend.kind === 'localStorage' ? 1 : MAX_SNAPSHOTS;
    list.unshift({ at: this.now(), reason, state });
    await this.backend.put('snapshots', list.slice(0, max));
    this.lastSnapshotAt = this.now();
  }

  async listSnapshots() {
    const list = (await this.backend.get('snapshots').catch(() => null)) || [];
    return list.map((s, index) => ({ index, at: s.at, reason: s.reason, ...summarizeSafe(s.state) }));
  }

  async getSnapshot(index) {
    const list = (await this.backend.get('snapshots')) || [];
    if (!list[index]) throw new DataError('That snapshot no longer exists.');
    return normalizeState(list[index].state);
  }

  /** Keeps unreadable data under a separate key so "start fresh" never destroys it. */
  async quarantine(raw) {
    const key = `unreadable-${dayKey()}-${this.now()}`;
    await this.backend.put(key, raw);
    return key;
  }

  async startFresh() {
    const state = defaultState(this.now());
    await this.backend.put('state', state);
    this.current = state;
    return state;
  }
}

function summarizeSafe(state) {
  try {
    return summarize(state);
  } catch {
    return {};
  }
}

function safeLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return null;
    ls.getItem('x');
    return ls;
  } catch {
    return null;
  }
}
