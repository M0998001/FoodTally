## Web app 2.0.1 — nutrition accuracy

- Validate USDA nutrient units and preserve missing values; prefer reported energy then specific Atwater energy.
- Track added sugar, trans fat, potassium, calcium, iron, magnesium, vitamins C/D/B12, alcohol and caffeine when supplied.
- Keep USDA source metadata with food snapshots and show source links; label offline food values as estimates.
- Restore mass units for legacy beverage rows with mass-based household portions. Remaining legacy values still require source verification.
- Preserve exact editable calorie overrides and quantities, including repeat logging. Avoid collapsing distinct USDA records.

# Changelog

## Web app 2.0.0 (branch `repair/foodtally-2.0`)

A reliability and usability repair of the web app in `docs/`, following the FoodTally 2.0 repair brief.
Existing logs from the first web version are migrated automatically and the original data is left untouched.

### Release blockers (P0)

| Brief | Problem found | Fix |
|---|---|---|
| P0-01 | No way to tell which version is live; a failed script load gave a blank screen. | Build version in the page (`<meta name="foodtally-build">`) and in Settings → About. A startup watchdog shows "FoodTally couldn't start" with **Reload** and **Reload fresh app files** instead of a blank screen. New **Live site check** workflow loads the published site after every Pages deploy and checks every app file, the food list and startup. All asset URLs are relative (work under `/FoodTally/`); `.nojekyll` kept. |
| P0-02 | `sw.js` used one fixed cache (`foodtally-v1`) with stale-while-revalidate, so phones could run a mix of old and new files and never see updates promptly. | Versioned, all-or-nothing app shell: every file is requested as `…?v=<version>` and cached in `foodtally-<version>`. Pages are network-first with an offline fallback to the matching cached copy. New versions install in the background; the app shows **Update** (and also picks it up on next launch). Only `foodtally-*` caches are cleaned. Version 1 installs upgrade automatically. `Tools/set_version.py` bumps every version reference at once. |
| P0-03 | `save()` swallowed write errors and callers still closed forms and showed "Added". Unreadable data was silently replaced with an empty database. | Storage moved to IndexedDB (localStorage fallback) behind `Store.commit()`, which resolves only after a durable write and throws `SaveError` otherwise. The screen only changes after a successful save; on failure the form stays open with your input and a clear error. Unreadable data opens a recovery screen (try again, save a raw copy, restore a backup, or start fresh while keeping a copy) and is never overwritten. Version-1 data (`localStorage['foodtally.v1']`) is migrated non-destructively. Daily recovery snapshots plus snapshots before restore/erase. Backups are validated and previewed before replacing anything. |
| P0-04 | A failed `foods.json` load could leave "Loading…" forever. | Explicit loading / loaded / error states with **Try again**; invalid records are skipped with a diagnostic; quick add and My Foods always work. |
| P0-05 | USDA search had no timeout, no cancellation and an unbounded cache; an older reply could overwrite a newer query. | 10 s timeout with `AbortController`, debounce, cancellation on new query and on closing the sheet, response validation, bounded 6-hour cache (40 queries), clear messages for rate limits, bad keys, offline/network failures, no results, plus **Try again**. Falls back to a request without the data-type filter if the API rejects it. |
| P0-06 | Fixed sheet layout could put Save under the keyboard; blur-on-scroll could swallow taps; closing/reopening could leave stale state. | Sheets size themselves to the visible area (`visualViewport`), so the footer **Add/Save** button stays above the keyboard; the focused field scrolls into view. Keyboard is dismissed on drag, not on scroll events. Escape, browser back / swipe-back and Cancel behave predictably (each sheet page is a history entry). Closing a sheet cancels its timers and requests. |

### Core correctness (P1)

- **Portions (P1-01):** entries store the food's reference serving (snapshot), quantity, unit and an optional calorie override separately; all nutrients are recalculated from these. Version-1 entries become "1 × what you logged" snapshots with identical totals.
- **Units and precision (P1-02):** grams and millilitres are kept apart (drinks in the built-in list and USDA "ml" servings are volume-based); conversion only via a known serving size; full precision internally, rounding only for display; fractions like `1/2`, `1 1/2`, `½` accepted; invalid amounts rejected.
- **Unknown vs zero (P1-03):** unknown nutrients show "—", mixed totals are labelled "partial"; CSV exports leave unknown values blank and include fiber, saturated fat and a `partial_nutrients` column.
- **Dates and goals (P1-04):** each entry stores its diary date; day-by-day arrows and a date picker on Today; log to any past day (including empty ones) and move entries between days; goals are stored with the date they start, so changing a goal never rewrites earlier days; weight date changes keep the typed value; averages are per logged day with the number of logged days shown.
- **Today (P1-05):** compact calorie ring with eaten / goal / remaining; optional protein, carb and fat targets; Breakfast, Lunch, Dinner and Snacks always shown, each with its own Add; tap an entry to change amount, calories, meal or date, duplicate it, or delete it with Undo.
- **Add Food (P1-06):** one search box over My Foods, Favorites, the built-in list and USDA; search matches brands, tolerates small typos and common alternative names, and removes duplicates; Recent foods can be logged again with one tap; quantity screen with fraction shortcuts, unit switch and live nutrition preview; My Foods can be created, edited, duplicated and deleted without touching past entries; a food with the same name is never overwritten.
- **History, Progress, Settings (P1-07):** month calendar with daily totals (tap any day); range charts with the goal line; weight chart with weigh-ins, 7-day rolling average and optional goal weight; weigh-ins editable and deletable; Settings grouped into Goals, Preferences, Food sources, Data and About, with last-backup date, restore preview and replace confirmation.

### Enhancements (P2) included

- Favorites (star on the food screen), one-tap re-log of recent foods, and "Copy yesterday's breakfast/lunch/…".

### Not implemented (P2, intentionally left out)

- Reusable meals / recipe builder.
- Barcode lookup and camera scanning.
- Nutrition-label scanning, water tracking.

### Tests

- `npm run test:unit`: 31 Node tests (portions, units, unknown vs zero, goals, dates/DST, food list validation, search, USDA client errors/timeouts/cache, storage migration, failed writes, corrupt data, snapshots, backups, CSV, version consistency, relative asset paths).
- `npm run test:e2e`: 36 Playwright browser tests (startup and tabs, logging and editing portions, grams/ml, overrides, unknown macros, past days, moving entries, undo/duplicate/copy, re-log, goals, macro targets, weights, midnight rollover, calendar, USDA success/429/network/no results/stale replies/closing during search, missing or damaged food list, custom foods, failed writes, corrupt storage, version-1 migration, backup/restore/invalid import, small screen and keyboard space, Escape/back, accessible names and tap targets, dark mode and landscape, offline reload and logging, version-1 → 2.0 upgrade with data kept, update prompt).
- Both run in GitHub Actions on every push and pull request, in Chromium and WebKit (the service-worker tests run in Chromium only; Playwright's WebKit build has limited service-worker support).
