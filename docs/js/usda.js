// USDA FoodData Central search client: timeout, cancellation, validation, bounded cache.
import { cleanNutrients, scaleN } from './nutrition.js?v=2.0.1';
import { fmtNum } from './util.js?v=2.0.1';
import { dedupeItems } from './search.js?v=2.0.1';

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
  addedSugar: 1235, transFat: 1257, potassium: 1092, calcium: 1087, iron: 1089,
  magnesium: 1090, vitC: 1162, vitD: 1114, vitB12: 1178, alcohol: 1018, caffeine: 1057,
};
const GRAM_IDS = new Set([1003, 1004, 1005, 1079, 2000, 1063, 1258, 1235, 1257, 1018]);
const MG_IDS = new Set([1093, 1253, 1092, 1087, 1089, 1090, 1162, 1057]);
const UG_IDS = new Set([1114, 1178]);
// Normalize only dimensionally compatible units; never guess an omitted unit.
function normalizedValue(id, unitName, value) {
  const unit = String(unitName || '').trim().toLowerCase().replace(/[µμ]/g, 'u');
  const power = { g: 0, mg: -3, ug: -6, mcg: -6 }[unit];
  if (typeof power !== 'number') return null;
  const target = GRAM_IDS.has(id) ? 0 : MG_IDS.has(id) ? -3 : UG_IDS.has(id) ? -6 : null;
  return target == null ? null : value * 10 ** (power - target);
}

function tidyCase(s) {
  s = String(s || '').trim();
  return s && s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s;
}

/** Converts one USDA search result to a loggable food, or null if it has no calorie value. */
export function parseUsdaFood(f) {
  if (!f || typeof f !== 'object' || f.fdcId == null || !f.description) return null;
  const vals = {};
  const energy = new Map();
  for (const nu of Array.isArray(f.foodNutrients) ? f.foodNutrients : []) {
    if (!nu || typeof nu !== 'object') continue;
    const id = Number(nu.nutrientId);
    if (!['number', 'string'].includes(typeof nu.value) || String(nu.value).trim() === '') continue;
    const v = Number(nu.value);
    if (!Number.isFinite(id) || !Number.isFinite(v) || v < 0) continue;
    if (NID.energy.includes(id)) {
      if (String(nu.unitName || '').trim().toUpperCase() === 'KCAL') energy.set(id, v);
    } else {
      const converted = normalizedValue(id, nu.unitName, v);
      if (converted != null) vals[id] = converted;
    }
  }
  // Prefer reported energy, then food-specific Atwater, then general Atwater.
  const kcal = energy.get(1008) ?? energy.get(2048) ?? energy.get(2047);
  if (kcal == null) return null;

  // Branded foods: nutrients are per 100 g or per 100 ml, matching the serving unit.
  const branded = f.dataType === 'Branded';
  const rawUnit = String(f.servingSizeUnit || '').trim().toLowerCase();
  const unit = ['g', 'grm', 'gm'].includes(rawUnit) ? 'g' : ['ml', 'mlt'].includes(rawUnit) ? 'ml' : null;
  const size = Number(f.servingSize);
  const per100 = cleanNutrients({
    kcal, protein: vals[NID.protein], carbs: vals[NID.carbs], fat: vals[NID.fat], satFat: vals[NID.satFat],
    sugar: vals[NID.sugar] ?? vals[NID.sugarNLEA], fiber: vals[NID.fiber], sodium: vals[NID.sodium], chol: vals[NID.chol],
    ...Object.fromEntries(['addedSugar','transFat','potassium','calcium','iron','magnesium','vitC','vitD','vitB12','alcohol','caffeine'].map(k => [k, vals[NID[k]]])),
  });
  if (!per100) return null;

  let servingName = '100 g';
  let servingAmount = 100;
  let servingUnit = 'g';
  if (branded && unit && Number.isFinite(size) && size > 0) {
    servingAmount = size;
    servingUnit = unit;
    const household = String(f.householdServingFullText || '').trim();
    servingName = household && !/^\d+(\.\d+)?\s*(g|ml)$/i.test(household) ? household : `${fmtNum(size)} ${unit}`;
  } else if (branded && unit === 'ml') {
    servingName = '100 ml';
    servingUnit = 'ml';
  } else if (branded && rawUnit && !unit) {
    // Unknown basis: do not invent a mass conversion.
    return null;
  }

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
    provenance: { fdcId: String(f.fdcId), dataType: String(f.dataType || ''), gtin: String(f.gtinUpc || ''), publicationDate: String(f.publishedDate || f.publicationDate || ''), marketCountry: String(f.marketCountry || ''), basis: '100 ' + servingUnit, quality: branded ? 'Manufacturer reported' : 'USDA reference' },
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
