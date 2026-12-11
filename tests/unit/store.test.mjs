import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DataError, SaveError, Store, LEGACY_KEY, makeBackup, normalizeState, parseBackup, migrateV1, defaultState } from '../../docs/js/store.js';
import { entryNutrients, makeEntry } from '../../docs/js/nutrition.js';
import { dailyTotalsCsv, foodLogCsv, weightsCsv, csvField } from '../../docs/js/csv.js';

const v1Text = readFileSync(new URL('../fixtures/v1-data.json', import.meta.url), 'utf8');
const v1 = JSON.parse(v1Text);

class FakeLocalStorage {
  constructor(init = {}) {
    this.map = new Map(Object.entries(init));
    this.failWrites = false;
  }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    if (this.failWrites) throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
    this.map.set(k, String(v));
  }
  removeItem(k) { this.map.delete(k); }
}

const newStore = (ls) => new Store({ indexedDB: null, localStorage: ls });
const sumKcal = (state) => state.entries.reduce((s, e) => s + entryNutrients(e).kcal, 0);

test('fresh start', async () => {
  const store = newStore(new FakeLocalStorage());
  const r = await store.load();
  assert.equal(r.status, 'fresh');
  assert.equal(r.state.entries.length, 0);
});

test('P0-03: version-1 data migrates without loss and the original is left untouched', async () => {
  const ls = new FakeLocalStorage({ [LEGACY_KEY]: v1Text });
  const store = newStore(ls);
  const r = await store.load();
  assert.equal(r.status, 'migrated');
  assert.equal(r.state.entries.length, 4);
  assert.equal(Object.keys(r.state.weights).length, 2);
  assert.equal(r.state.customFoods.length, 1);
  assert.equal(r.state.goals[0].kcal, 1800);
  const v1Total = v1.entries.reduce((s, e) => s + e.n.kcal, 0);
  assert.ok(Math.abs(sumKcal(r.state) - v1Total) < 1e-9, 'calorie totals unchanged');
  const protein = r.state.entries.reduce((s, e) => s + (entryNutrients(e).protein || 0), 0);
  assert.ok(Math.abs(protein - (2.596 + 28)) < 1e-9);
  assert.equal(ls.getItem(LEGACY_KEY), v1Text, 'version-1 data is not modified');
  // Reload: same data, no second migration.
  const again = await newStore(ls).load();
  assert.equal(again.status, 'loaded');
  assert.equal(again.state.entries.length, 4);
});

test('entries logged in an old version-1 window after migration are merged once, deletions stick', async () => {
  const ls = new FakeLocalStorage({ [LEGACY_KEY]: v1Text });
  const store = newStore(ls);
  const { state } = await store.load();
  // delete a migrated entry in v2
  const next = structuredClone(state);
  next.entries = next.entries.filter((e) => e.id !== 'm1a');
  await store.commit(next);
  // old window adds a new v1 entry
  const v1b = JSON.parse(v1Text);
  v1b.entries.push({ id: 'late', ts: Date.parse('2026-12-10T21:00:00'), name: 'Tea', meal: 'snack', amount: '1 cup', n: { kcal: 2 }, manual: false, source: 'builtin' });
  ls.setItem(LEGACY_KEY, JSON.stringify(v1b));
  const r = await newStore(ls).load();
  const ids = r.state.entries.map((e) => e.id).sort();
  assert.deepEqual(ids, ['late', 'm1b', 'm1c', 'm1d']);
});

test('P0-03: a failed write throws SaveError and keeps the previous saved state', async () => {
  const ls = new FakeLocalStorage();
  const store = newStore(ls);
  const { state } = await store.load();
  const next = structuredClone(state);
  next.entries.push(makeEntry({ item: { name: 'Toast', servingName: '1 slice', n: { kcal: 80 } }, qty: 1, unit: 'serving', meal: 'breakfast', date: '2026-12-10' }));
  await store.commit(next);
  ls.failWrites = true;
  const failing = structuredClone(next);
  failing.entries = [];
  await assert.rejects(store.commit(failing), (e) => e instanceof SaveError && e.quota);
  assert.equal(store.current.entries.length, 1, 'in-memory state not replaced');
  ls.failWrites = false;
  const reloaded = await newStore(ls).load();
  assert.equal(reloaded.state.entries.length, 1, 'saved data intact after the failed write');
});

test('P0-03: unreadable saved data is never replaced with an empty database', async () => {
  const ls = new FakeLocalStorage({ 'foodtally.v2.state': '{not json' });
  await assert.rejects(newStore(ls).load(), DataError);
  assert.equal(ls.getItem('foodtally.v2.state'), '{not json', 'left untouched');
  const ls2 = new FakeLocalStorage({ [LEGACY_KEY]: '{"version":1, broken' });
  await assert.rejects(newStore(ls2).load(), (e) => e instanceof DataError && e.source === 'v1');
  const ls3 = new FakeLocalStorage({ 'foodtally.v2.state': JSON.stringify({ schema: 99 }) });
  await assert.rejects(newStore(ls3).load(), DataError);
  // "Start fresh" keeps a copy of the unreadable data.
  const store = newStore(ls);
  await store.init();
  await store.quarantine('{not json');
  await store.startFresh();
  assert.ok([...ls.map.keys()].some((k) => k.includes('unreadable-')));
});

test('invalid records are quarantined, duplicate IDs fixed', () => {
  const s = defaultState();
  const e = makeEntry({ item: { name: 'A', servingName: '1', n: { kcal: 10 } }, qty: 1, unit: 'serving', meal: 'lunch', date: '2026-12-10', id: 'dup' });
  s.entries = [e, { ...structuredClone(e) }, { id: 'bad', date: 'nope' }];
  const n = normalizeState(s);
  assert.equal(n.entries.length, 2);
  assert.notEqual(n.entries[0].id, n.entries[1].id);
  assert.equal(n.meta.quarantine.length, 1);
});

test('snapshots are taken daily and before risky operations', async () => {
  let now = Date.parse('2026-12-10T10:00:00');
  const ls = new FakeLocalStorage();
  const store = new Store({ indexedDB: null, localStorage: ls, now: () => now });
  const { state } = await store.load();
  await store.commit(state); // first save: snapshot of the starting state
  await store.commit(state); // same day: no new snapshot
  assert.equal((await store.listSnapshots()).length, 1);
  await store.commit(state, { snapshotReason: 'Before restore' });
  const list = await store.listSnapshots();
  assert.equal(list[0].reason, 'Before restore');
});

test('backups: round trip, version-1 backups, invalid files rejected', () => {
  const state = migrateV1(v1);
  const text = makeBackup(state, '2.0.0');
  const parsed = parseBackup(text);
  assert.equal(parsed.info.entries, 4);
  assert.equal(parsed.info.weights, 2);
  assert.ok(Math.abs(sumKcal(parsed.state) - sumKcal(state)) < 1e-9);
  const old = parseBackup(v1Text);
  assert.equal(old.info.format, 1);
  assert.equal(old.state.entries.length, 4);
  assert.throws(() => parseBackup('hello'), DataError);
  assert.throws(() => parseBackup('{"foo": 1}'), DataError);
  assert.throws(() => parseBackup(JSON.stringify({ app: 'FoodTally', format: 2, data: { schema: 2 } })), DataError);
});

test('CSV exports: unknown values blank, fiber and saturated fat included, formulas neutralised', () => {
  const state = migrateV1(v1);
  const food = foodLogCsv(state).trim().split('\n');
  assert.ok(food[0].includes('fiber_g') && food[0].includes('saturated_fat_g'));
  const quick = food.find((l) => l.includes('Quick add'));
  const columns = food[0].split(',');
  const fields = quick.split(',');
  assert.equal(fields.length, columns.length);
  assert.equal(fields[columns.indexOf('calories')], '300');
  assert.equal(fields.at(-1), 'yes');
  assert.ok(columns.includes('addedSugar_g') && columns.includes('potassium_mg'));
  assert.ok(fields.slice(columns.indexOf('calories') + 1, -1).every((value) => value === ''), 'every unknown nutrient is blank');
  const daily = dailyTotalsCsv(state).trim().split('\n');
  assert.ok(daily[0].includes('partial_nutrients') && daily[0].includes('calorie_goal'));
  assert.ok(daily.some((l) => l.startsWith('2026-12-10,') && l.includes('protein')), 'partial protein flagged');
  assert.ok(weightsCsv(state).includes('2026-12-10,182.4'));
  assert.equal(csvField('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvField('-5'), '-5');
});
