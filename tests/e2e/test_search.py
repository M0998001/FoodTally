"""Food search: built-in list states and USDA online search behaviour."""
from conftest import USDA_FIXTURE, fulfill_json, slow, usda_route


def usda_names(app):
    return app.page.locator("#add-results .group").last.locator("[data-action=pick-food] .name").all_inner_texts()


def wait_usda_settled(app):
    app.page.wait_for_function("!document.querySelector('#add-results .group:last-child .spinner')", timeout=10000)


def test_usda_success_chicken_eggs_branded(app):
    app.page.route("https://api.nal.usda.gov/**", usda_route(lambda r, q: fulfill_json(r, USDA_FIXTURE.get(q.lower(), {"foods": []}))))
    app.open()
    app.open_add()
    for q, expect in [("chicken", "Chicken, broilers"), ("eggs", "Egg, whole, raw"), ("cheerios", "Cheerios")]:
        app.search(q)
        app.page.wait_for_function(f"document.querySelector('#add-results').innerText.includes({expect!r})", timeout=5000)
    app.page.locator("#add-results [data-action=pick-food]", has_text="Cheerios").last.click()
    assert "Cheerios" in app.page.inner_text(".sheet-body")
    assert app.page.locator("#log-est").inner_text() == "140 kcal"  # 359 kcal/100 g × 39 g
    app.primary().click()
    app.sheet_closed()
    e = app.state()["entries"][0]
    assert e["source"] == "usda" and e["ref"]["servingAmount"] == 39 and e["ref"]["servingUnit"] == "g"


def test_usda_branded_drink_stays_ml(app):
    app.page.route("https://api.nal.usda.gov/**", usda_route(lambda r, q: fulfill_json(r, USDA_FIXTURE.get(q.lower(), {"foods": []}))))
    app.open()
    app.open_add()
    app.search("orange juice")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('100% Orange Juice')")
    app.page.locator("#add-results [data-action=pick-food]", has_text="100% Orange Juice").click()
    assert app.page.locator("[data-group=unit]").all_inner_texts() == ["Servings", "Millilitres"]


def test_usda_rapid_queries_never_show_stale_results(app):
    def handler(route, q):
        if q.lower() == "chicken":
            slow(route, app.base, 2500)  # the older query answers last
        try:
            fulfill_json(route, USDA_FIXTURE.get(q.lower(), {"foods": []}))
        except Exception:
            pass  # cancelled by the app: that's expected

    app.page.route("https://api.nal.usda.gov/**", usda_route(handler))
    app.open()
    app.open_add()
    app.search("chicken")
    app.page.wait_for_timeout(700)  # chicken request is now in flight
    app.search("eggs")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('Egg, whole, raw')")
    app.page.wait_for_timeout(3000)  # give the slow chicken answer time to arrive
    text = app.page.inner_text("#add-results")
    assert "Chicken, broilers" not in text
    assert "Egg, whole, raw" in text


def test_usda_429_network_failure_no_results_and_retry(app):
    mode = {"m": "429"}

    def handler(route, q):
        if mode["m"] == "429":
            fulfill_json(route, {"error": {"code": "OVER_RATE_LIMIT"}}, status=429)
        elif mode["m"] == "network":
            route.abort("internetdisconnected")
        else:
            fulfill_json(route, USDA_FIXTURE.get(q.lower(), {"foods": []}))

    app.page.route("https://api.nal.usda.gov/**", usda_route(handler))
    app.open()
    app.open_add()
    app.search("chicken")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('limit')")
    assert app.page.locator("[data-action=manual]").count() == 1, "manual entry still available"
    mode["m"] = "network"
    app.search("eggs")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('Couldn’t reach')")
    mode["m"] = "ok"
    app.page.click("[data-action=retry-online]")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('Egg, whole, raw')")
    app.search("zzqx")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('No matches in the USDA database')")


def test_closing_sheet_during_search_is_safe(app):
    def handler(route, q):
        slow(route, app.base, 1500)
        try:
            fulfill_json(route, USDA_FIXTURE.get(q.lower(), {"foods": []}))
        except Exception:
            pass

    app.page.route("https://api.nal.usda.gov/**", usda_route(handler))
    app.open()
    app.open_add()
    app.search("chicken")
    app.page.wait_for_timeout(600)
    app.page.click("[data-action=sheet-close]")
    app.sheet_closed()
    app.page.wait_for_timeout(2000)
    app.open_add()
    assert app.page.input_value("#food-search") == "", "reopened sheet starts clean"
    app.assert_no_errors(allow=("api.nal.usda.gov", "Failed to load resource", "net::"))


def test_food_list_unavailable_shows_error_and_manual_entry_works(app):
    app.page.route("**/foods.json*", lambda r: r.fulfill(status=404, body="not found"))
    app.page.route("https://api.nal.usda.gov/**", lambda r: r.abort())
    app.open()
    app.open_add()
    app.search("apple")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('couldn’t load')")
    assert app.page.locator("#add-results .spinner").count() == 0 or "Searching USDA" in app.page.inner_text("#add-results")
    app.page.click("[data-action=manual]")
    app.page.fill("#m-kcal", "95")
    app.primary().click()
    app.sheet_closed()
    assert len(app.state()["entries"]) == 1
    # Retry once the file is back.
    app.page.unroute("**/foods.json*")
    app.open_add()
    app.search("apple")
    app.page.click("[data-action=retry-foods]")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('1 medium (182 g)')")


def test_malformed_food_list(app):
    app.page.route("**/foods.json*", lambda r: r.fulfill(status=200, content_type="application/json", body="[{broken"))
    app.open()
    app.open_add()
    app.search("apple")
    app.page.wait_for_function("document.querySelector('#add-results').innerText.includes('damaged')")


def test_custom_foods_edit_duplicate_delete_independent_of_log(app):
    app.open()
    app.open_add()
    app.search("Grandma lasagna")
    app.page.click("[data-action=manual]")
    app.page.fill("#m-kcal", "520")
    app.page.fill("#m-protein", "28")
    app.primary().click()
    app.sheet_closed()
    # A second food with the same name is a new food, not an overwrite.
    app.open_add()
    app.search("Grandma lasagna")
    app.page.click("[data-action=manual]")
    app.page.fill("#m-kcal", "600")
    app.primary().click()
    app.sheet_closed()
    assert [f["n"]["kcal"] for f in app.state()["customFoods"]] == [520, 600]
    # Edit one food: logged entries keep their own snapshot.
    app.tab("settings")
    app.page.click("[data-action=my-foods]")
    app.page.locator("[data-action=food-edit]").first.click()
    app.page.fill("#fe-kcal", "700")
    app.primary().click()
    app.page.wait_for_selector("[data-action=food-edit]")
    s = app.state()
    assert sorted(f["n"]["kcal"] for f in s["customFoods"]) == [600, 700]
    assert sorted(e["ref"]["n"]["kcal"] for e in s["entries"]) == [520, 600]
    app.page.locator("[data-action=food-edit]").first.click()
    app.page.click("[data-action=food-duplicate]")
    app.page.wait_for_function("window.__foodtally.state.customFoods.length === 3")
    app.page.locator("[data-action=food-edit]").first.click()
    app.page.once("dialog", lambda d: d.accept())
    app.page.click("[data-action=food-delete]")
    app.page.wait_for_function("window.__foodtally.state.customFoods.length === 2")
    assert len(app.state()["entries"]) == 2
