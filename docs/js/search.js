// Built-in food list loading/validation and forgiving local search. Unit-tested in Node.
import { cleanNutrients, scaleN } from './nutrition.js?v=2.0.1';

/* ---------------- Built-in food list ---------------- */

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Validates foods.json records. Invalid records are skipped and reported, never fatal. */
export function parseFoodList(list) {
  const foods = [];
  const skipped = [];
  const seen = new Set();
  if (!Array.isArray(list)) throw new Error('the file is not a list of foods');
  list.forEach((r, index) => {
    const reason = validateRecord(r);
    if (reason) {
      skipped.push({ index, name: r && r.name, reason });
      return;
    }
    const key = 'builtin:' + slug(r.name);
    if (seen.has(key)) {
      skipped.push({ index, name: r.name, reason: 'duplicate name' });
      return;
    }
    seen.add(key);
    const per100 = cleanNutrients({
      kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat, satFat: r.satFat,
      sugar: r.sugar, fiber: r.fiber, sodium: r.sodium, chol: r.cholesterol,
    });
    if (!per100) { skipped.push({ index, name: r.name, reason: 'invalid nutrition' }); return; }
    foods.push({
      key,
      name: r.name.trim(),
      brand: null,
      category: r.category || null,
      source: 'builtin',
      provenance: { quality: 'Estimated', basis: '100 ' + (r.unit === 'ml' ? 'ml' : 'g') },
      servingName: String(r.serving || '1 serving'),
      servingAmount: r.grams,
      servingUnit: r.unit === 'ml' ? 'ml' : 'g',
      // foods.json stores values per 100 g (or 100 ml); convert to one serving.
      n: scaleN(per100, r.grams / 100),
    });
  });
  return { foods, skipped };
}

function validateRecord(r) {
  if (!r || typeof r !== 'object') return 'not an object';
  if (typeof r.name !== 'string' || !r.name.trim()) return 'missing name';
  if (!(Number.isFinite(r.grams) && r.grams > 0)) return 'missing serving size';
  if (!(Number.isFinite(r.kcal) && r.kcal >= 0)) return 'missing calories';
  if (r.unit != null && r.unit !== 'g' && r.unit !== 'ml') return 'unknown unit';
  return null;
}

/** Loads foods.json once, with explicit loading / loaded / error states and retry. */
export function createFoodList({ url = 'foods.json', fetchImpl = (...a) => fetch(...a), onChange = () => {} } = {}) {
  const state = { status: 'idle', foods: [], skipped: [], error: null };
  let pending = null;
  function set(patch) {
    Object.assign(state, patch);
    onChange(state);
  }
  function load({ retry = false } = {}) {
    if (pending) return pending;
    if (state.status === 'loaded' && !retry) return Promise.resolve(state);
    set({ status: 'loading', error: null });
    pending = Promise.resolve()
      .then(() => fetchImpl(url, retry ? { cache: 'reload' } : undefined))
      .then((res) => {
        if (!res.ok) throw new Error(`the server returned ${res.status}`);
        return res.json().catch(() => {
          throw new Error('the file is damaged (not valid JSON)');
        });
      })
      .then((list) => {
        const { foods, skipped } = parseFoodList(list);
        if (!foods.length) throw new Error('it contains no valid foods');
        if (skipped.length) console.warn(`FoodTally: skipped ${skipped.length} invalid food records`, skipped);
        set({ status: 'loaded', foods, skipped, error: null });
        return state;
      })
      .catch((err) => {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const detail = err instanceof TypeError ? (offline ? 'you’re offline' : 'it couldn’t be downloaded') : err.message;
        set({ status: 'error', error: `The built-in food list couldn’t load (${detail}).` });
        return state;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  return { state, load };
}

/* ---------------- Search ---------------- */

export function normalizeText(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function words(s) {
  return normalizeText(s).split(/[^a-z0-9]+/).filter(Boolean);
}

/** Tiny plural stripper: "eggs" → "egg", "berries" → "berry", "tomatoes" → "tomato". */
export function singular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(oes|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Common alternative names and spellings, mapped to words used in the food list. */
export const SYNONYMS = {
  coke: 'cola', pepsi: 'cola', soda: 'cola', pop: 'cola',
  oj: 'orange juice', pb: 'peanut butter', pbj: 'peanut butter jelly',
  yoghurt: 'yogurt', doughnut: 'donut', catsup: 'ketchup',
  hotdog: 'hot dog', hamburger: 'hamburger', burger: 'hamburger',
  mac: 'macaroni', spaghetti: 'spaghetti pasta', noodle: 'pasta',
  chickpea: 'chickpeas', garbanzo: 'chickpeas', courgette: 'zucchini', aubergine: 'eggplant',
  prawn: 'shrimp', mince: 'ground', crisps: 'potato chips',
};

/** Edit distance, stopping early once it exceeds `max`. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev[j - 2] + 1);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Lower is a better match; null = no match. Every query word must match some word. */
export function matchScore(text, queryWords, normalizedQuery) {
  const tw = words(text);
  const candidates = tw.concat(tw.map(singular));
  let score = 0;
  for (const qw of queryWords) {
    const q = singular(qw);
    if (candidates.some((w) => w === qw || w === q)) continue;
    if (candidates.some((w) => w.startsWith(q))) {
      score += 1;
      continue;
    }
    if (q.length >= 4 && candidates.some((w) => w.includes(q))) {
      score += 3;
      continue;
    }
    const maxTypos = q.length >= 8 ? 2 : q.length >= 4 ? 1 : 0;
    // Small typos: "chiken" → "chicken", "brocoli" → "broccoli"; also as a prefix ("chikn" → "chicken").
    const typoMatch = (w) =>
      editDistance(q, w, maxTypos) <= maxTypos ||
      (w.length > q.length && editDistance(q, w.slice(0, q.length), maxTypos) <= maxTypos);
    if (maxTypos && candidates.some((w) => w.length >= 3 && typoMatch(w))) {
      score += 5;
      continue;
    }
    return null;
  }
  const nt = normalizeText(text);
  if (nt === normalizedQuery) score -= 10;
  else if (nt.startsWith(normalizedQuery)) score -= 5;
  if (tw.length && (singular(tw[0]) === singular(queryWords[0]) || tw[0].startsWith(queryWords[0]))) score -= 2;
  return score;
}

function expandSynonyms(queryWords) {
  let changed = false;
  const out = [];
  for (const w of queryWords) {
    const syn = SYNONYMS[w] || SYNONYMS[singular(w)];
    if (syn && syn !== w) {
      changed = true;
      out.push(...syn.split(' '));
    } else out.push(w);
  }
  return changed ? out : null;
}

const itemText = (item) => (item.brand ? `${item.name} ${item.brand}` : item.name);

/** Ranks items for a query. Matches name and brand, tolerates small typos and common synonyms. */
export function rankFoods(items, query, limit = 40) {
  const nq = normalizeText(query).trim();
  const qw = words(nq);
  if (!qw.length) return [];
  const variants = [[qw, nq, 0]];
  const expanded = expandSynonyms(qw);
  if (expanded) variants.push([expanded, expanded.join(' '), 1]);
  const scored = [];
  for (const item of items) {
    let best = null;
    for (const [words_, norm, penalty] of variants) {
      const s = matchScore(itemText(item), words_, norm);
      if (s != null && (best == null || s + penalty < best)) best = s + penalty;
    }
    if (best != null) scored.push({ item, s: best });
  }
  scored.sort((a, b) => a.s - b.s || a.item.name.length - b.item.name.length);
  return dedupeItems(scored.map((x) => x.item)).slice(0, limit);
}

/** Removes repeated foods (same name, brand and calories per serving). */
export function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const identity = item.provenance?.fdcId || item.provenance?.gtin;
    const key = identity ? `source:${item.source}:${identity}` : [normalizeText(item.name).replace(/[^a-z0-9]+/g, ' ').trim(), normalizeText(item.brand || ''), item.n?.kcal ?? -1, item.servingName, item.servingAmount ?? '', item.servingUnit ?? '', JSON.stringify(Object.entries(item.n || {}).sort())].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
