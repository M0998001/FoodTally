# FoodTally

A simple iPhone app for counting calories. Search for a food (or type in your own calorie number), log it, and FoodTally keeps a running total for the day. The counter starts over at midnight, and every day is saved so you can look back at your history. You can also log your weight each day and see how it changes alongside what you eat.

Built with SwiftUI, SwiftData and Swift Charts. No accounts, no ads, and your data stays on your phone.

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

## Getting started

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

Leave a field empty if you don't know it. Then regenerate the app's JSON file:

```bash
python3 Tools/build_foods.py
```

The script checks for duplicates and obvious mistakes (like more sugar than total carbs) before it writes the file.

## Data and privacy

Everything you log is stored on your device with SwiftData. The app only goes online to send search text to the USDA FoodData Central API.

## Notes

- Nutrition values are averages and estimates. Actual products and portions vary.
- The built-in values are approximate figures based on typical USDA data.
- FoodTally isn't medical advice.
- Food data: U.S. Department of Agriculture, Agricultural Research Service, FoodData Central.
