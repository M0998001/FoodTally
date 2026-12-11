// USDA FoodData Central search client: timeout, cancellation, validation, bounded cache.
import { cleanNutrients, scaleN } from './nutrition.js?v=2.0.0';
import { fmtNum } from './util.js?v=2.0.0';
import { dedupeItems } from './search.js?v=2.0.0';

export const USDA_URL = 'https://api.nal.usda.gov/fdc/v1/foods/search';
export const DEMO_KEY = 'DEMO_KEY';
const DATA_TYPES = 'Foundation,SR Legacy,Survey (FNDDS),Branded';

export class UsdaError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'UsdaError';
    this.kind = kind; // 'rate' | 'key' | 'http' | 'timeout' | 'network' | 'offline' | 'invalid'
  }
}

const MESSAGES = {
  rate: 'Online search limit reached for now. Add your own free USDA API key in Settings for many more searches, or try again later.',
  key: 'The USDA API key in Settings wasn’t accepted. Check it, or clear it to use the shared demo key.',
  timeout: 'The USDA database took too long to answer.',
  network: 'Couldn’t reach the USDA database.',
  offline: 'You’re offline.',
  invalid: 'The USDA database sent an unexpected answer.',
};

const NID = {
  energy: [1008, 2047, 2048], protein: 1003, fat: 1004, carbs: 1005, fiber: 1079,
  sugar: 2000, sugarNLEA: 1063, sodium: 1093, chol: 1253, satFat: 1258,
};

function tidyCase(s) {
  s = String(s || '').trim();
  return s && s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s;
}

/** Converts one USDA search result to a loggable food, or null if it has no calorie value. */
export function parseUsdaFood(f) {
  if (!f || typeof f !== 'object' || f.fdcId == null || !f.description) return null;
  const vals = {};
  let kcal = null;
  for (const nu of Array.isArray(f.foodNutrients) ? f.foodNutrients : []) {
    const id = Number(nu && nu.nutrientId);
    const v = Number(nu && nu.value);
    if (!Number.isFinite(id) || nu.value == null || !Number.isFinite(v)) continue;
    if (NID.energy.includes(id)) {
      // Only kcal (some records also list kJ); prefer the standard energy value 1008.
      if (String(nu.unitName || '').toUpperCase() === 'KCAL' && (kcal == null || id === 1008)) kcal = v;
    } else {
      vals[id] = v;
    }
  }
  if (kcal == null) return null;

  // Branded foods: nutrients are per 100 g or per 100 ml, matching the serving unit.
  const rawUnit = String(f.servingSizeUnit || '').toLowerCase();
  const unit = ['g', 'grm', 'gm'].includes(rawUnit) ? 'g' : ['ml', 'mlt'].includes(rawUnit) ? 'ml' : null;
  const size = Number(f.servingSize);
  const per100 = cleanNutrients({
    kcal, protein: vals[NID.protein], carbs: vals[NID.carbs], fat: vals[NID.fat], satFat: vals[NID.satFat],
    sugar: vals[NID.sugar] ?? vals[NID.sugarNLEA], fiber: vals[NID.fiber], sodium: vals[NID.sodium], chol: vals[NID.chol],
  });
  if (!per100) return null;

  let servingName = '100 g';
  let servingAmount = 100;
  let servingUnit = 'g';
  if (unit && Number.isFinite(size) && size > 0) {
    servingAmount = size;
    servingUnit = unit;
    const household = String(f.householdServingFullText || '').trim();
    servingName = household && !/^\d+(\.\d+)?\s*(g|ml)$/i.test(household) ? household : `${fmtNum(size)} ${unit}`;
  } else if (rawUnit && rawUnit !== 'g') {
    // Unknown serving unit (e.g. "IU"): fall back to the per-100 g basis USDA reports.
    servingName = '100 g';
  }

  const branded = f.dataType === 'Branded';
  return {
    key: 'usda:' + f.fdcId,
    name: tidyCase(f.description),
    brand: branded ? tidyCase(f.brandName || f.brandOwner) || null : null,
    category: branded ? 'Branded product' : 'Generic (USDA)',
    source: 'usda',
    servingName,
    servingAmount,
    servingUnit,
    n: scaleN(per100, servingAmount / 100),
    branded,
  };
}

/** Validates a search response and converts it. Generic foods first, then branded; no duplicates. */
export function parseUsdaResponse(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.foods)) {
    throw new UsdaError('invalid', MESSAGES.invalid);
  }
  const items = data.foods.map(parseUsdaFood).filter(Boolean);
  return dedupeItems(items.filter((i) => !i.branded).concat(items.filter((i) => i.branded)));
}

/**
 * Creates a client with a small in-memory cache.
 * search(query, { apiKey, signal }) resolves to items, or rejects with UsdaError, or with an
 * AbortError if the caller's signal was aborted (callers should ignore those).
 */
export function createUsdaClient({
  fetchImpl = (...a) => fetch(...a),
  timeoutMs = 10000,
  cacheSize = 40,
  cacheTtlMs = 6 * 3600 * 1000,
  now = () => Date.now(),
} = {}) {
  const cache = new Map();

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (now() - hit.at > cacheTtlMs) {
      cache.delete(key);
      return null;
    }
    cache.delete(key); // refresh LRU order
    cache.set(key, hit);
    return hit.items;
  }
  function cachePut(key, items) {
    cache.set(key, { at: now(), items });
    while (cache.size > cacheSize) cache.delete(cache.keys().next().value);
  }

  async function request(query, apiKey, signal, withDataType) {
    const params = new URLSearchParams({ api_key: apiKey || DEMO_KEY, query, pageSize: '30' });
    if (withDataType) params.set('dataType', DATA_TYPES);
    const res = await fetchImpl(`${USDA_URL}?${params}`, { signal });
    if (res.status === 429) throw new UsdaError('rate', MESSAGES.rate);
    if (res.status === 401 || res.status === 403) throw new UsdaError('key', MESSAGES.key);
    // If the server rejects the data-type filter, retry once without it.
    if (res.status === 400 && withDataType) return request(query, apiKey, signal, false);
    if (!res.ok) throw new UsdaError('http', `The USDA database returned an error (${res.status}). Try again later.`);
    let data;
    try {
      data = await res.json();
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new UsdaError('invalid', MESSAGES.invalid);
    }
    return parseUsdaResponse(data);
  }

  async function search(query, { apiKey = '', signal } = {}) {
    const q = String(query || '').trim();
    const key = `${(apiKey || '').trim() ? 'k' : 'd'}|${q.toLowerCase()}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new UsdaError('offline', MESSAGES.offline);

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const items = await request(q, (apiKey || '').trim(), controller.signal, true);
      cachePut(key, items);
      return items;
    } catch (err) {
      if (err instanceof UsdaError) throw err;
      if (timedOut) throw new UsdaError('timeout', MESSAGES.timeout);
      if (signal && signal.aborted) throw err; // caller cancelled: let them ignore it
      if (err && err.name === 'AbortError') throw new UsdaError('timeout', MESSAGES.timeout);
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      throw new UsdaError(offline ? 'offline' : 'network', offline ? MESSAGES.offline : MESSAGES.network);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  return { search, cache, clearCache: () => cache.clear() };
}
