# FoodTally

A simple iPhone app for counting calories. Search for a food (or type in your own calorie number), log it, and FoodTally keeps a running total for the day. The counter starts over at midnight, and every day is saved so you can look back at your history. You can also log your weight each day and see how it changes alongside what you eat.

FoodTally comes in two versions with the same features:

- **Web app** (`docs/`): runs on any iPhone from the Home Screen, no Mac needed. **Open it: <https://m0998001.github.io/FoodTally/>**
- **Native iOS app** (`FoodTally/`, `FoodTally.xcodeproj`): SwiftUI + SwiftData + Swift Charts, built with Xcode on a Mac.

No accounts, no ads, and your data stays on your phone.

## Use it on your iPhone (web app)

1. Open <https://m0998001.github.io/FoodTally/> in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**.
3. Open FoodTally from the new Home Screen icon. It runs full-screen, works offline, and keeps your log on the device.

Use the Home Screen icon every time. On iPhone, the Home Screen app and a Safari tab each keep their own separate data. You can back up or restore everything from **Settings → Your data**.

### Publishing the web app

The web app is served by GitHub Pages from the `docs/` folder of `main` (Settings → Pages → Deploy from a branch → `main` / `/docs`). Every push to `main` updates the live site, so:

1. Make changes on a branch and open a pull request. The **Tests** workflow runs the unit and browser tests.
2. If you changed anything in `docs/`, set a new version so installed apps update cleanly: `python3 Tools/set_version.py 2.0.1`.
3. Merge only when the checks are green. After Pages publishes, the **Live site check** workflow loads the real site and confirms the new version, every app file and startup.

Installed apps pick up a new version on their next launch, or right away from the **Update** banner (also Settings → About → Check for updates). Saved logs are never touched by updates.

### Running the tests

```bash
npm run test:unit                      # Node 20+
pip install playwright pytest && python -m playwright install chromium
npm run test:e2e                       # or: FOODTALLY_BROWSERS=chromium,webkit python -m pytest tests/e2e
```

See [CHANGELOG.md](CHANGELOG.md) for what changed in web app 2.0.

## Features

- **Food search**
  - About 275 common foods built in, so search works instantly, even offline.
  - When you're online it also searches [USDA FoodData Central](https://fdc.nal.usda.gov), the U.S. government's food database. That covers generic foods plus hundreds of thousands of brand-name products.
  - Shows calories plus protein, carbs, fat, saturated fat, sugar, fiber, sodium and cholesterol whenever they're known.
- **Your own numbers**
  - On any food, turn on "Enter my own calories" to log your number instead of the database estimate.
  - "Quick add / enter my own calories" lets you log anything from scratch with whatever nutrition you know.
  - Foods you enter can be saved to **My Foods** so they show up in search next time.
- **Logging**
  - Log by servings or by grams.
  - Group food by meal: breakfast, lunch, dinner or snacks.
  - Recent foods can be logged again with one tap.
  - Tap an entry to edit it; swipe to delete.
- **Daily reset**: the Today screen switches to a fresh day at midnight, even if the app is open. Earlier days aren't erased. They move to History.
- **History**: a chart of calories per day against your goal, your daily average, days at or under goal, and a list of past days you can open, edit or add to.
- **Weight tracking (optional)**: log one weigh-in a day in lb or kg. The **Progress** tab charts your weight next to your calorie intake (daily totals plus a 7-day average) and sums up the change, e.g. "your weight changed by −3.2 lb (about −0.4 lb per week) while you averaged 1,910 kcal a day".
- **Export**: save your food log, daily totals and weights as CSV files for Excel, Numbers or Google Sheets.

## Requirements

- Xcode 16 or newer
- iOS 17 or newer (iPhone or iPad)

## Native app: getting started

1. Clone the repo and open `FoodTally.xcodeproj` in Xcode.
2. Pick a simulator or your iPhone and press **Run** (⌘R).
3. To run on your own iPhone, select the **FoodTally** target → **Signing & Capabilities**, choose your Team, and change the Bundle Identifier from `com.example.FoodTally` to something unique, e.g. `com.yourname.FoodTally`.

### USDA API key (recommended)

Online search works straight away using USDA's shared `DEMO_KEY`, but that key only allows about 30 searches an hour. For regular use:

1. Get a free key at <https://api.data.gov/signup/> (it takes a minute; the key is emailed to you).
2. In the app, open **Settings → Food database** and paste it in. That raises the limit to 1,000 searches an hour.

The key is stored on the device only. Don't commit a personal key to the repo.

## Project layout

```
FoodTally/
├── FoodTally.xcodeproj
├── FoodTally/
│   ├── App/                 App entry point
│   ├── Models/              SwiftData models (FoodEntry, WeightEntry, CustomFood), Nutrients, settings
│   ├── Services/            Built-in food list + search, USDA client, daily totals, CSV export
│   ├── Utilities/           Date/number helpers
│   ├── Views/
│   │   ├── Today/           Today screen and the shared day log
│   │   ├── AddFood/         Search, log, quick add, edit
│   │   ├── History/         Calorie history chart and day list
│   │   ├── Progress/        Weight + calorie trends, weigh-in sheet
│   │   ├── Settings/        Settings and CSV export
│   │   └── Components/      Shared UI pieces
│   ├── Resources/foods.json Built-in food list (generated)
│   └── Assets.xcassets      App icon and accent color
├── docs/                    Web app (GitHub Pages): index.html, styles.css, sw.js, foods.json, js/ modules
├── tests/                   Unit tests (Node), browser tests (Playwright), fixtures, live-site check
└── Tools/
    ├── foods.psv            Editable source for the built-in food list
    └── build_foods.py       Regenerates foods.json from foods.psv
```

## How the daily reset works

Each logged food is saved with a timestamp. The Today screen shows only the entries between midnight and midnight on the current day. When the date changes (the app listens for the system's day-change notification, and checks again whenever it comes back to the foreground), it moves to the new day and the total starts at zero. Yesterday's entries stay where they were, and History adds them up by day. Because totals are worked out from the entries, editing or adding food to a past day updates that day's total automatically.

## Adding foods to the built-in list

The built-in foods live in `Tools/foods.psv`. It's a plain text file with one food per line, values separated by `|`, and nutrients given **per 100 g**:

```
name|category|serving|serving_grams|kcal|protein_g|carbs_g|fat_g|sat_fat_g|sugar_g|fiber_g|sodium_mg|cholesterol_mg
Banana|Fruits|1 medium|118|89|1.1|22.8|0.3|0.1|12.2|2.6|1|0
```

Leave a field empty if you don't know it. Then regenerate the JSON file for both apps (and bump the web version):

```bash
python3 Tools/build_foods.py
python3 Tools/set_version.py 2.0.1
```

The script checks for duplicates and obvious mistakes (like more sugar than total carbs) before it writes the file.

## Data and privacy

Everything you log is stored on your device (SwiftData in the native app, IndexedDB in the web app). The app only goes online to send search text to the USDA FoodData Central API.

## Notes

- Nutrition values are averages and estimates. Actual products and portions vary.
- The built-in values are approximate figures based on typical USDA data, not individually verified source records. Food detail screens label these estimates explicitly. USDA search results include the original record ID and source category; branded values are manufacturer-reported. Unknown nutrient values are not inferred.
- FoodTally isn't medical advice.
- Food data: U.S. Department of Agriculture, Agricultural Research Service, FoodData Central.
