"""Startup, logging, portions, dates, goals and weights."""
import re


def entry_kcal(app, name):
    return app.page.evaluate(
        """(name) => {
          const s = window.__foodtally.state;
          const e = s.entries.find((x) => x.name === name);
          if (!e) return null;
          const f = e.unit === 'serving' ? e.qty : e.qty / e.ref.servingAmount;
          return e.kcalOverride != null ? e.kcalOverride : e.ref.n.kcal * f;
        }""",
        name,
    )


def test_startup_all_tabs_and_add_food(app):
    app.open()
    assert app.page.locator("h1").first.inner_text() == "Today"
    for tab, heading in [("history", "History"), ("progress", "Progress"), ("settings", "Settings")]:
        app.tab(tab)
        assert app.page.locator("h1").first.inner_text() == heading
    assert app.page.locator("#build-version").inner_text() == app.page.evaluate("window.__foodtally.BUILD")
    app.tab("diary")
    app.open_add()
    app.search("apple")
    app.page.wait_for_selector("#add-results [data-action=pick-food]")
    app.assert_no_errors(allow=("api.nal.usda.gov", "Failed to load resource"))


def test_log_fraction_then_edit_quantity_recalculates(app):
    app.open()
    app.open_add()
    app.search("banana")
    app.pick("Banana")
    app.page.click("[data-action=qty-set][data-value='0.5']")
    assert app.page.locator("#log-est").inner_text() == "53 kcal"  # 105 kcal per medium banana
    app.primary().click()
    app.sheet_closed()
    assert round(entry_kcal(app, "Banana")) == 53
    # Edit: change the amount to 2 servings; every nutrient is recalculated.
    app.page.click("[data-action=edit-entry]")
    app.page.fill("#log-qty", "2")
    app.primary().click()
    app.sheet_closed()
    assert round(entry_kcal(app, "Banana")) == 210
    protein = app.page.evaluate("(() => { const e = window.__foodtally.state.entries[0]; return e.ref.n.protein * e.qty; })()")
    assert abs(protein - 2.596) < 0.01
    app.page.reload()
    app.page.wait_for_function("window.__foodtally && window.__foodtally.state")
    assert round(entry_kcal(app, "Banana")) == 210, "saved entry survives reload"
    app.assert_no_errors(allow=("api.nal.usda.gov", "Failed to load resource"))


def test_grams_portion_and_switching_units(app):
    app.open()
    app.open_add()
    app.search("white rice")
    app.pick("White rice (cooked)")  # 130 kcal per 100 g, 1 cup = 158 g
    app.page.click("[data-action=seg][data-group=unit][data-value=g]")
    assert app.page.input_value("#log-qty") == "158"
    app.page.fill("#log-qty", "250")
    assert app.page.locator("#log-est").inner_text() == "325 kcal"
    # Switch back and forth several times: no drift.
    for _ in range(3):
        app.page.click("[data-action=seg][data-group=unit][data-value=serving]")
        app.page.click("[data-action=seg][data-group=unit][data-value=g]")
    assert app.page.locator("#log-est").inner_text() == "325 kcal"
    app.primary().click()
    app.sheet_closed()
    assert round(entry_kcal(app, "White rice (cooked)")) == 325


def test_drink_is_volume_based(app):
    app.open()
    app.open_add()
    app.search("orange juice")
    app.pick("Orange juice")
    labels = app.page.locator("[data-group=unit]").all_inner_texts()
    assert labels == ["Servings", "Millilitres"]


def test_own_calories_override(app):
    app.open()
    app.open_add()
    app.search("pizza")
    app.pick("Pizza (cheese)")
    app.page.fill("#log-override", "300")
    assert "struck" in app.page.get_attribute("#log-est", "class")
    app.primary().click()
    app.sheet_closed()
    assert entry_kcal(app, "Pizza (cheese)") == 300
    assert "your value" in app.page.inner_text("#screen")


def test_quick_add_unknown_macros_are_not_zero(app):
    app.open()
    app.open_add()
    app.page.click("[data-action=manual]")
    app.page.fill("#m-kcal", "300")
    app.primary().click()
    app.sheet_closed()
    macros = app.page.locator(".macro b").all_inner_texts()
    assert macros[0].startswith("—"), macros  # protein unknown, not "0 g"
    assert "300" in app.page.locator(".summary-stats").inner_text()
    # Add a food with protein: total becomes partial.
    app.open_add()
    app.search("egg")
    app.pick("Egg (hard-boiled)")
    app.primary().click()
    app.sheet_closed()
    assert "partial" in app.page.locator(".macro.p").inner_text().lower()


def test_meals_always_shown_and_per_meal_add(app):
    app.open()
    for meal in ["Breakfast", "Lunch", "Dinner", "Snacks"]:
        assert app.page.locator(f"[data-action=add-food]", has_text=f"Add to {meal}").count() == 1
    app.open_add("dinner")
    assert "Add to Dinner" in app.page.inner_text(".sheet-bar h2")
    app.search("apple")
    app.pick("Apple")
    assert app.page.locator("[data-group=meal].on").inner_text() == "Dinner"


def test_log_empty_past_day_and_move_entry(app):
    app.open()
    app.page.click("[data-action=day-step][data-dir='-1']")
    assert app.page.locator("h1").first.inner_text() == "Yesterday"
    app.open_add("lunch")
    app.search("apple")
    app.pick("Apple")
    app.primary().click()
    app.sheet_closed()
    state = app.state()
    today = app.page.evaluate("window.__foodtally.ui.today")
    assert state["entries"][0]["date"] < today
    assert app.page.locator("h1").first.inner_text() == "Yesterday"
    # Move it to today.
    app.page.click("[data-action=edit-entry]")
    app.page.fill("#log-date", today)
    app.page.locator("#log-date").dispatch_event("change")
    app.primary().click()
    app.sheet_closed()
    assert app.state()["entries"][0]["date"] == today


def test_delete_with_undo_duplicate_and_copy_yesterday(app):
    app.open()
    app.page.click("[data-action=day-step][data-dir='-1']")
    app.open_add("breakfast")
    app.search("oatmeal")
    app.pick("Oatmeal")
    app.primary().click()
    app.sheet_closed()
    app.page.click("[data-action=go-today]")
    app.page.click("[data-action=copy-meal][data-meal=breakfast]")
    app.page.wait_for_function("window.__foodtally.state.entries.length === 2")
    app.page.click("[data-action=edit-entry]")
    app.page.click("[data-action=entry-duplicate]")
    app.page.wait_for_function("window.__foodtally.state.entries.length === 3")
    app.page.click("[data-action=edit-entry] >> nth=0")
    app.page.click("[data-action=entry-delete]")
    app.page.wait_for_function("window.__foodtally.state.entries.length === 2")
    app.page.click("#toast .toast-action")
    app.page.wait_for_function("window.__foodtally.state.entries.length === 3")
    ids = [e["id"] for e in app.state()["entries"]]
    assert len(ids) == len(set(ids)), "no duplicate IDs"


def test_recent_food_one_tap_relog(app):
    app.open()
    app.open_add()
    app.search("apple")
    app.pick("Apple")
    app.page.click("[data-action=qty-set][data-value='2']")
    app.primary().click()
    app.sheet_closed()
    app.open_add()
    app.page.click("[data-action=quick-log]")
    app.page.wait_for_function("window.__foodtally.state.entries.length === 2")
    qtys = [e["qty"] for e in app.state()["entries"]]
    assert qtys == [2, 2]


def test_goal_change_keeps_history(app):
    app.open()
    app.tab("settings")
    app.page.fill("#goal-kcal", "2300")
    app.page.locator("#goal-kcal").dispatch_event("change")
    app.page.wait_for_function("window.__foodtally.state.goals.length === 2")
    app.tab("diary")
    assert "2,300 kcal" in app.page.locator(".summary-stats").inner_text()
    app.page.click("[data-action=day-step][data-dir='-1']")
    assert "2,000 kcal" in app.page.locator(".summary-stats").inner_text(), "yesterday keeps its old goal"


def test_macro_targets_optional(app):
    app.open()
    app.tab("settings")
    app.page.fill("#goal-protein", "120")
    app.page.locator("#goal-protein").dispatch_event("change")
    app.page.wait_for_timeout(200)
    app.tab("diary")
    assert "/ 120 g" in app.page.locator(".macro.p").inner_text()
    app.tab("settings")
    app.page.fill("#goal-protein", "")
    app.page.locator("#goal-protein").dispatch_event("change")
    app.page.wait_for_timeout(200)
    app.tab("diary")
    assert "/ 120" not in app.page.locator(".macro.p").inner_text()


def test_weight_date_change_keeps_typed_value_and_edit_delete(app):
    app.open()
    app.tab("progress")
    app.page.click("[data-action=weight][data-allowdate='1']")
    app.page.fill("#w-value", "181.4")
    yesterday = app.page.evaluate("(() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })()")
    yesterday = app.page.evaluate("""(() => { const d = new Date(); d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })()""")
    app.page.fill("#w-date", yesterday)
    app.page.locator("#w-date").dispatch_event("change")
    assert app.page.input_value("#w-value") == "181.4", "typed value survives a date change"
    app.primary().click()
    app.sheet_closed()
    weights = app.state()["weights"]
    assert list(weights) == [yesterday]
    assert abs(weights[yesterday] / 0.45359237 - 181.4) < 1e-6
    app.page.click(f"[data-action=weight][data-date='{yesterday}']")
    app.page.fill("#w-value", "180")
    app.primary().click()
    app.sheet_closed()
    assert abs(app.state()["weights"][yesterday] / 0.45359237 - 180) < 1e-6
    app.page.click(f"[data-action=weight][data-date='{yesterday}']")
    app.page.click("[data-action=weight-delete]")
    app.sheet_closed()
    assert app.state()["weights"] == {}


def test_midnight_rollover(context, server):
    page = context.new_page()
    page.clock.install(time="2026-12-10T23:59:00-05:00")  # explicit offset: the test machine may run in UTC
    page.goto(server.url)
    page.wait_for_function("window.__foodtallyBooted === true")
    page.click(".round-btn[data-action=add-food]")
    page.click("[data-action=manual]")
    page.fill("#m-kcal", "300")
    page.click("#sheet-primary")
    page.wait_for_function("!document.body.classList.contains('sheet-open')")
    assert "300 kcal" in page.locator(".summary-stats").inner_text()
    page.clock.fast_forward("02:00")
    page.wait_for_timeout(200)
    assert "FRIDAY, DECEMBER 11" in page.locator(".eyebrow").first.inner_text().upper()
    assert "0 kcal" in page.locator(".summary-stats div").first.inner_text()
    page.click("#tabbar [data-tab=history]")
    assert re.search(r"300", page.locator(".cal-day.logged").first.inner_text())


def test_history_calendar_opens_any_day(app):
    app.open()
    app.tab("history")
    days = app.page.locator(".cal-day:not([disabled])")
    assert days.count() >= 1
    days.first.click()
    assert app.page.locator("h1").first.inner_text() not in ("History",)
    assert app.page.locator("[data-action=add-food]", has_text="Add to Lunch").count() == 1
