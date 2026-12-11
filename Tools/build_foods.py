#!/usr/bin/env python3
"""Regenerate FoodTally/Resources/foods.json from Tools/foods.psv.

Usage:  python3 Tools/build_foods.py
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "Tools" / "foods.psv"
DST = ROOT / "FoodTally" / "Resources" / "foods.json"
WEB_DST = ROOT / "docs" / "foods.json"

NUMERIC = ["grams", "kcal", "protein", "carbs", "fat", "satFat",
           "sugar", "fiber", "sodium", "cholesterol"]


def num(value):
    value = value.strip()
    return float(value) if value else None


def main():
    foods, errors, seen = [], [], set()
    for line_no, line in enumerate(SRC.read_text().splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split("|")
        if len(parts) != 13:
            errors.append(f"line {line_no}: expected 13 fields, got {len(parts)}")
            continue
        name, category, serving = (p.strip() for p in parts[:3])
        values = dict(zip(NUMERIC, (num(p) for p in parts[3:])))
        if values["grams"] is None or values["kcal"] is None:
            errors.append(f"line {line_no}: serving grams and kcal are required")
            continue
        if name.lower() in seen:
            errors.append(f"line {line_no}: duplicate food '{name}'")
        seen.add(name.lower())
        for small, big in (("sugar", "carbs"), ("satFat", "fat")):
            if values[small] is not None and values[big] is not None and values[small] > values[big] + 0.05:
                errors.append(f"line {line_no}: {small} > {big} for '{name}'")
        food = {"name": name, "category": category, "serving": serving}
        food.update({k: v for k, v in values.items() if v is not None})
        # These legacy drink rows use mass-based household portions (not fluid volume).
        # Other legacy drinks are approximate volume entries; never infer a density.
        mass_drinks = {"Cola", "Lemon-lime soda", "Orange juice", "Apple juice",
                       "Liquor (vodka, whiskey, rum, 80 proof)", "Beer (regular)",
                       "Light beer", "Red wine", "White wine"}
        food["unit"] = "ml" if category == "Beverages" and name not in mass_drinks else "g"
        foods.append(food)

    if errors:
        print("\n".join(errors), file=sys.stderr)
        sys.exit(1)

    DST.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(foods, indent=1, ensure_ascii=False) + "\n"
    DST.write_text(text)
    WEB_DST.write_text(text)
    print(f"Wrote {len(foods)} foods to {DST.relative_to(ROOT)} and {WEB_DST.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
