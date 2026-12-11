// Release checks: versions match everywhere, the service worker caches every app file, and all
// asset URLs are project-relative (so the app works under /FoodTally/ on GitHub Pages).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const docs = new URL('../../docs/', import.meta.url);
const read = (p) => readFileSync(new URL(p, docs), 'utf8');
const { BUILD } = await import('../../docs/js/version.js');

test('version is the same in version.js, sw.js, index.html and every import', () => {
  assert.match(BUILD, /^\d+\.\d+\.\d+$/);
  assert.ok(read('sw.js').includes(`const VERSION = '${BUILD}'`));
  const html = read('index.html');
  assert.ok(html.includes(`<meta name="foodtally-build" content="${BUILD}">`));
  assert.ok(html.includes(`js/app.js?v=${BUILD}`) && html.includes(`styles.css?v=${BUILD}`));
  for (const f of readdirSync(new URL('js/', docs))) {
    const src = read(`js/${f}`);
    for (const m of src.matchAll(/from\s+'(\.\/[^']+)'/g)) assert.ok(m[1].endsWith(`?v=${BUILD}`), `${f}: ${m[1]}`);
  }
  assert.ok(read('js/app.js').includes('foods.json?v=${BUILD}'));
});

test('service worker precaches every app file, and they exist', () => {
  const sw = read('sw.js');
  for (const f of readdirSync(new URL('js/', docs))) assert.ok(sw.includes(`./js/${f}\${V}`), `sw.js is missing js/${f}`);
  for (const m of sw.matchAll(/'\.\/([^'$`]+)'|`\.\/([^`$]+)\$\{V\}`/g)) {
    const path = m[1] || m[2];
    if (path) assert.ok(existsSync(new URL(path, docs)), `missing file ${path}`);
  }
});

test('index.html and manifest use only relative URLs (works under /FoodTally/)', () => {
  const html = read('index.html');
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(!m[1].startsWith('/'), m[1]);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.start_url, './');
  for (const icon of manifest.icons) assert.ok(existsSync(new URL(icon.src, docs)), icon.src);
  assert.ok(existsSync(new URL('.nojekyll', docs)));
});
