#!/usr/bin/env python3
"""Checks the published app: python tests/live_check.py https://m0998001.github.io/FoodTally/"""
import re
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

base = sys.argv[1].rstrip("/") + "/"
expected = re.search(r"BUILD = '([^']+)'", open("docs/js/version.js").read()).group(1)


def get(path):
    with urllib.request.urlopen(base + path, timeout=30) as r:
        return r.status, r.headers.get("Content-Type", ""), r.read()


problems = []
html = b""
for attempt in range(10):  # the Pages CDN can take a few minutes to update
    status, ctype, html = get("")
    build = re.search(rb'<meta name="foodtally-build" content="([^"]+)"', html)
    if status == 200 and build and build.group(1).decode() == expected:
        break
    time.sleep(30)
else:
    problems.append(f"live page does not report build {expected} (README or old page served?)")

sw = open("docs/sw.js").read()
assets = re.findall(r"'\./([^'$`]+)'", sw) + [p + f"?v={expected}" for p in re.findall(r"`\./([^`$]+)\$\{V\}`", sw)]
for path in assets:
    try:
        status, ctype, body = get(path)
        if status != 200 or not body:
            problems.append(f"{path}: HTTP {status}")
        elif path.startswith("js/") and "javascript" not in ctype:
            problems.append(f"{path}: served as {ctype}")
    except Exception as e:  # noqa: BLE001
        problems.append(f"{path}: {e}")

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 390, "height": 844})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "api.nal.usda.gov" not in m.text else None)
    page.goto(base)
    page.wait_for_function("window.__foodtallyBooted === true", timeout=30000)
    for tab in ["history", "progress", "settings", "diary"]:
        page.click(f"#tabbar [data-tab={tab}]")
    page.click(".round-btn[data-action=add-food]")
    page.fill("#food-search", "apple")
    page.wait_for_selector("#add-results [data-action=pick-food]", timeout=15000)
    problems += [f"browser error: {e}" for e in errors]
    browser.close()

if problems:
    print("LIVE CHECK FAILED\n" + "\n".join(problems))
    sys.exit(1)
print(f"Live site OK: build {expected}, {len(assets)} files, app starts and searches.")
