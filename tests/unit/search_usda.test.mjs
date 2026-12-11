import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFoodList, parseFoodList, rankFoods, editDistance } from '../../docs/js/search.js';
import { UsdaError, createUsdaClient, parseUsdaResponse } from '../../docs/js/usda.js';
import { portionFactor, normalizeRef } from '../../docs/js/nutrition.js';

const foodsJson = JSON.parse(readFileSync(new URL('../../docs/foods.json', import.meta.url)));
const { foods } = parseFoodList(foodsJson);
const names = (list) => list.map((f) => f.name);

test('built-in list: every record is valid; drinks are in ml', () => {
  const { skipped } = parseFoodList(foodsJson);
  assert.equal(skipped.length, 0);
  assert.ok(foods.length > 250);
  const cola = foods.find((f) => f.name === 'Cola');
  assert.equal(cola.servingUnit, 'g');
  assert.equal(foods.find((f) => f.name === 'Water').servingUnit, 'ml');
  assert.equal(foods.find((f) => f.name === 'Orange juice').servingAmount, 248);
  assert.equal(foods.find((f) => f.name === 'Banana').servingUnit, 'g');
});

test('P0-04: invalid records are skipped with a reason, not fatal', () => {
  const { foods: ok, skipped } = parseFoodList([
    { name: 'Good', serving: '1', grams: 100, kcal: 50 },
    { name: '', grams: 100, kcal: 1 },
    { name: 'No kcal', grams: 100 },
    { name: 'Bad grams', grams: -1, kcal: 1 },
    null,
    { name: 'Good', serving: '1', grams: 100, kcal: 50 },
  ]);
  assert.deepEqual(names(ok), ['Good']);
  assert.equal(skipped.length, 5);
  assert.ok(skipped.every((s) => s.reason));
  assert.throws(() => parseFoodList({ not: 'a list' }));
});

test('P0-04: food list loader reports errors and recovers on retry', async () => {
  let calls = 0;
  const responses = [
    () => Promise.reject(new TypeError('Failed to fetch')),
    () => Promise.resolve({ ok: true, json: () => Promise.reject(new SyntaxError('bad')) }),
    () => Promise.resolve({ ok: false, status: 404 }),
    () => Promise.resolve({ ok: true, json: () => Promise.resolve([{ name: 'Apple', serving: '1', grams: 182, kcal: 52 }]) }),
  ];
  const list = createFoodList({ fetchImpl: () => responses[calls++]() });
  await list.load();
  assert.equal(list.state.status, 'error');
  assert.match(list.state.error, /couldn’t/);
  await list.load({ retry: true });
  assert.equal(list.state.status, 'error');
  assert.match(list.state.error, /damaged/);
  await list.load({ retry: true });
  assert.match(list.state.error, /404/);
  await list.load({ retry: true });
  assert.equal(list.state.status, 'loaded');
  assert.equal(list.state.foods.length, 1);
});

test('search ranking: common foods, plurals, typos, synonyms', () => {
  assert.equal(rankFoods(foods, 'chicken')[0].name.startsWith('Chicken'), true);
  assert.ok(names(rankFoods(foods, 'eggs')).includes('Egg (hard-boiled)'));
  assert.ok(names(rankFoods(foods, 'chiken breast')).includes('Chicken breast (grilled, skinless)'), 'typo');
  assert.ok(names(rankFoods(foods, 'brocoli')).some((n) => n.startsWith('Broccoli')), 'typo');
  assert.equal(rankFoods(foods, 'coke')[0].name, 'Cola', 'synonym');
  assert.ok(names(rankFoods(foods, 'yoghurt')).some((n) => n.includes('yogurt')), 'synonym');
  assert.ok(names(rankFoods(foods, 'berries')).includes('Strawberries'));
  assert.ok(names(rankFoods(foods, 'tomatoes')).includes('Tomato'));
  assert.equal(rankFoods(foods, 'zzzzqqq').length, 0);
  assert.equal(editDistance('chiken', 'chicken'), 1);
});

test('search matches brand names and removes duplicates', () => {
  const items = [
    { key: 'a', name: 'Protein Bar', brand: 'Acme', n: { kcal: 200 }, servingName: '1 bar' },
    { key: 'b', name: 'Protein Bar', brand: 'Acme', n: { kcal: 200 }, servingName: '1 bar' },
    { key: 'c', name: 'Protein Bar', brand: 'Other', n: { kcal: 210 }, servingName: '1 bar' },
  ];
  assert.deepEqual(rankFoods(items, 'acme bar').map((i) => i.key), ['a']);
  assert.equal(rankFoods(items, 'protein bar').length, 2);
});

const usdaFixture = {
  foods: [
    { fdcId: 1, description: 'Apples, fuji, with skin, raw', dataType: 'SR Legacy', foodNutrients: [
      { nutrientId: 1008, unitName: 'KCAL', value: 63 }, { nutrientId: 1062, unitName: 'kJ', value: 264 },
      { nutrientId: 1003, unitName: 'G', value: 0.2 }, { nutrientId: 2000, unitName: 'G', value: 13.3 }] },
    { fdcId: 2, description: 'ORANGE JUICE', dataType: 'Branded', brandOwner: 'SUNNY FARMS', servingSize: 240, servingSizeUnit: 'MLT',
      householdServingFullText: '1 cup', foodNutrients: [{ nutrientId: 1008, unitName: 'KCAL', value: 46 }, { nutrientId: 1093, unitName: 'MG', value: 4 }] },
    { fdcId: 3, description: 'No energy', dataType: 'Foundation', foodNutrients: [{ nutrientId: 1003, value: 1 }] },
    { fdcId: 4, description: 'Chicken breast', dataType: 'Foundation', foodNutrients: [{ nutrientId: 2047, unitName: 'KCAL', value: 120 }] },
    'garbage',
  ],
};

test('USDA response parsing: units, per-serving values, generic first, invalid skipped', () => {
  const items = parseUsdaResponse(usdaFixture);
  assert.deepEqual(items.map((i) => i.key), ['usda:1', 'usda:4', 'usda:2']);
  const apple = items[0];
  assert.equal(apple.servingName, '100 g');
  assert.equal(apple.n.kcal, 63);
  assert.equal(apple.n.fat, undefined, 'missing nutrient stays unknown');
  const oj = items[2];
  assert.equal(oj.name, 'Orange Juice');
  assert.equal(oj.brand, 'Sunny Farms');
  assert.equal(oj.servingUnit, 'ml', 'liquid stays volume-based');
  assert.equal(oj.servingAmount, 240);
  assert.ok(Math.abs(oj.n.kcal - 110.4) < 1e-9);
  assert.equal(portionFactor(normalizeRef(oj), 120, 'ml'), 0.5);
  assert.throws(() => parseUsdaResponse({ error: 'x' }), UsdaError);
});

function fakeResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test('P0-05: USDA client handles 429, bad key, timeout, network failure, abort, and caches with a limit', async () => {
  const client429 = createUsdaClient({ fetchImpl: async () => fakeResponse(429, {}) });
  await assert.rejects(client429.search('x'), (e) => e.kind === 'rate');
  const client403 = createUsdaClient({ fetchImpl: async () => fakeResponse(403, {}) });
  await assert.rejects(client403.search('x'), (e) => e.kind === 'key');
  const clientNet = createUsdaClient({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(clientNet.search('x'), (e) => e.kind === 'network');
  const clientBad = createUsdaClient({ fetchImpl: async () => fakeResponse(200, { nope: true }) });
  await assert.rejects(clientBad.search('x'), (e) => e.kind === 'invalid');

  const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const slow = createUsdaClient({ fetchImpl: hang, timeoutMs: 50 });
  await assert.rejects(slow.search('x'), (e) => e.kind === 'timeout');

  const ctrl = new AbortController();
  const pending = createUsdaClient({ fetchImpl: hang, timeoutMs: 5000 }).search('x', { signal: ctrl.signal });
  ctrl.abort();
  await assert.rejects(pending, (e) => e.name === 'AbortError' && !(e instanceof UsdaError));

  let calls = 0;
  const cached = createUsdaClient({ fetchImpl: async () => { calls++; return fakeResponse(200, usdaFixture); }, cacheSize: 2 });
  await cached.search('apple');
  await cached.search('Apple ');
  assert.equal(calls, 1, 'same query served from cache');
  await cached.search('b');
  await cached.search('c');
  assert.equal(cached.cache.size, 2, 'cache is bounded');

  const urls = [];
  const retry400 = createUsdaClient({ fetchImpl: async (url) => { urls.push(url); return urls.length === 1 ? fakeResponse(400, {}) : fakeResponse(200, usdaFixture); } });
  const items = await retry400.search('apple');
  assert.equal(items.length, 3);
  assert.ok(urls[0].includes('dataType=') && !urls[1].includes('dataType='), 'retries without the data-type filter');
});
