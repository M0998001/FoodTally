"""Small screens, keyboard/back behaviour, accessibility, offline use and app updates."""
import pytest

from conftest import App, DOCS, FIXTURES


def test_small_viewport_primary_button_visible(browser, server):
    ctx = browser.new_context(viewport={"width": 320, "height": 568}, service_workers="block")
    page = ctx.new_page()
    app = App(page, server.url).open()
    app.open_add()
    app.search("banana")
    app.pick("Banana")
    page.click("#log-qty")
    box = page.locator("#sheet-primary").bounding_box()
    assert box and box["y"] + box["height"] <= 568, box
    # Simulate the on-screen keyboard shrinking the visible area: the footer button stays visible.
    page.evaluate("document.documentElement.style.setProperty('--vvh', '300px')")
    box = page.locator("#sheet-primary").bounding_box()
    assert box["y"] + box["height"] <= 300 + 30, box
    ctx.close()


def test_escape_and_back_navigation(app):
    app.open()
    app.open_add()
    app.search("apple")
    app.pick("Apple")
    app.page.keyboard.press("Escape")
    app.page.wait_for_selector("#food-search")
    assert app.page.input_value("#food-search") == "apple", "back returns to the search with the query kept"
    app.page.go_back()
    app.sheet_closed()
    app.open_add()
    app.page.click("[data-action=sheet-close]")
    app.sheet_closed()
    app.open_add()
    app.page.wait_for_timeout(100)
    assert app.page.locator(".sheet").count() == 1


def test_tap_targets_and_accessible_names(app):
    app.open()
    for tab in ["diary", "history", "progress", "settings"]:
        app.tab(tab)
        unnamed = app.page.evaluate("""() => [...document.querySelectorAll('button, a, input:not([type=hidden])')]
          .filter((el) => el.offsetParent !== null)
          .filter((el) => !(el.getAttribute('aria-label') || el.innerText.trim() || el.labels?.length || el.placeholder || el.closest('label')))
          .map((el) => el.outerHTML.slice(0, 80))""")
        assert not unnamed, unnamed
        small = app.page.evaluate("""() => [...document.querySelectorAll('#screen button, #tabbar button')]
          .filter((el) => el.offsetParent !== null)
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.height < 30 || r.width < 30).length""")
        assert small == 0, f"{tab}: {small} small tap targets"


def test_dark_mode_and_landscape(browser, server):
    ctx = browser.new_context(viewport={"width": 844, "height": 390}, color_scheme="dark", service_workers="block")
    page = ctx.new_page()
    app = App(page, server.url).open()
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    assert bg == "rgb(0, 0, 0)"
    app.open_add()
    assert page.is_visible("#food-search")
    ctx.close()


@pytest.fixture
def sw_context(browser):
    if browser.name_ != "chromium":
        pytest.skip("service-worker tests run in Chromium (WebKit's Playwright build has limited SW support)")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="allow")
    yield ctx
    ctx.close()


def wait_controlled(page):
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=15000)


def test_offline_reload_and_manual_logging(sw_context, server):
    page = sw_context.new_page()
    app = App(page, server.url).open()
    page.reload()
    page.wait_for_function("window.__foodtallyBooted === true")
    wait_controlled(page)
    sw_context.set_offline(True)
    page.reload()
    page.wait_for_function("window.__foodtallyBooted === true")
    assert page.locator("h1").first.inner_text() == "Today"
    app.open_add()
    app.search("banana")
    page.wait_for_selector("#add-results [data-action=pick-food]")  # cached food list works offline
    page.click("[data-action=manual]")
    page.fill("#m-kcal", "250")
    page.click("#sheet-primary")
    app.sheet_closed()
    assert len(app.state()["entries"]) == 1
    sw_context.set_offline(False)


def test_installed_version1_upgrades_without_losing_data(sw_context, server):
    v1_site = FIXTURES / "v1-site"
    server.set_root(v1_site)
    page = sw_context.new_page()
    page.goto(server.url)
    page.wait_for_selector("text=Nothing logged")
    page.wait_for_function("navigator.serviceWorker.controller !== null || new Promise(r => setTimeout(() => r(false), 100))")
    page.reload()
    wait_controlled(page)
    # Log food with version 1.
    page.click(".large-title .round-btn")
    page.fill("#food-search", "banana")
    page.locator("#add-results [data-action=pick-food]").first.click()
    page.click("#sheet-primary")
    page.wait_for_function("JSON.parse(localStorage.getItem('foodtally.v1')).entries.length === 1")

    # Publish the new version.
    server.set_root(DOCS)
    for _ in range(3):  # v1 serves its cached page first; the new worker takes over, then the page reloads fresh
        page.reload()
        page.wait_for_timeout(1500)
        if page.evaluate("!!document.querySelector('meta[name=foodtally-build]')"):
            break
    page.wait_for_function("window.__foodtallyBooted === true", timeout=15000)
    build = page.evaluate("window.__foodtally.BUILD")
    assert build == page.evaluate("document.querySelector('meta[name=foodtally-build]').content")
    state = page.evaluate("window.__foodtally.state")
    assert len(state["entries"]) == 1 and state["entries"][0]["name"] == "Banana"
    assert round(state["entries"][0]["ref"]["n"]["kcal"]) == 105
    caches = page.evaluate("caches.keys()")
    assert "foodtally-v1" not in caches and f"foodtally-{build}" in caches
    # Offline still works on the new version.
    wait_controlled(page)
    sw_context.set_offline(True)
    page.reload()
    page.wait_for_function("window.__foodtallyBooted === true")
    assert page.evaluate("window.__foodtally.BUILD") == build
    sw_context.set_offline(False)


def test_new_version_offers_update_and_keeps_data(sw_context, server, tmp_path):
    import shutil

    site = tmp_path / "site"
    shutil.copytree(DOCS, site)
    server.set_root(site)
    page = sw_context.new_page()
    app = App(page, server.url).open()
    page.reload()
    wait_controlled(page)
    app.open_add()
    page.click("[data-action=manual]")
    page.fill("#m-kcal", "123")
    page.click("#sheet-primary")
    app.sheet_closed()
    # Release 9.9.9 (all-or-nothing version bump), then check for updates from Settings.
    import subprocess, sys
    (tmp_path / "Tools").mkdir()
    shutil.copy(DOCS.parent / "Tools" / "set_version.py", tmp_path / "Tools" / "set_version.py")
    (tmp_path / "docs").symlink_to(site)
    subprocess.run([sys.executable, str(tmp_path / "Tools" / "set_version.py"), "9.9.9"], check=True, capture_output=True)
    app.tab("settings")
    page.click("[data-action=check-update]")
    page.wait_for_selector("[data-action=apply-update]", timeout=15000)
    page.click("[data-action=apply-update]")
    page.wait_for_function("window.__foodtally && window.__foodtally.BUILD === '9.9.9'", timeout=15000)
    page.wait_for_function("window.__foodtallyBooted === true")
    assert app.state()["entries"][0]["ref"]["n"]["kcal"] == 123
    assert page.evaluate("caches.keys()") == ["foodtally-9.9.9"]
