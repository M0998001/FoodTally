"""Shared fixtures for FoodTally browser tests (Playwright, sync API).

Run:  python3 -m pytest tests/e2e -q
Browsers: set FOODTALLY_BROWSERS=chromium,webkit (default: chromium).
"""
import functools
import http.server
import json
import os
import pathlib
import threading

import pytest
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
FIXTURES = ROOT / "tests" / "fixtures"
BROWSERS = [b.strip() for b in os.environ.get("FOODTALLY_BROWSERS", "chromium").split(",") if b.strip()]


class Handler(http.server.SimpleHTTPRequestHandler):
    """Serves the current site root with GitHub Pages-like caching headers."""

    server_version = "FoodTallyTest"

    def translate_path(self, path):
        path = path.split("?", 1)[0].split("#", 1)[0]
        rel = path.lstrip("/")
        return str(self.server.root / rel)

    def do_GET(self):
        # /__delay?ms=N answers after N ms; tests use it to make a mocked USDA reply slow without
        # blocking Playwright's event handling.
        if self.path.startswith("/__delay"):
            import time
            from urllib.parse import parse_qs, urlparse

            ms = int(parse_qs(urlparse(self.path).query).get("ms", ["0"])[0])
            time.sleep(ms / 1000)
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            return
        super().do_GET()

    def send_head(self):
        # Like GitHub Pages (content ETags), never answer 304 just because a file's timestamp is
        # older: when tests swap site versions, a changed file must be served.
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "max-age=600")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server:
    def __init__(self):
        self.httpd = http.server.ThreadingHTTPServer(("localhost", 0), Handler)
        self.httpd.root = DOCS
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://localhost:{self.httpd.server_address[1]}/"

    def set_root(self, path):
        self.httpd.root = pathlib.Path(path)

    def close(self):
        self.httpd.shutdown()


@pytest.fixture(scope="session")
def server():
    s = Server()
    yield s
    s.close()


@pytest.fixture(autouse=True)
def reset_root(server):
    server.set_root(DOCS)
    yield
    server.set_root(DOCS)


@pytest.fixture(scope="session")
def pw():
    with sync_playwright() as p:
        yield p


@pytest.fixture(scope="session", params=BROWSERS)
def browser(pw, request):
    b = getattr(pw, request.param).launch()
    b.name_ = request.param
    yield b
    b.close()


class App:
    """A page plus helpers. Collects console errors and uncaught exceptions."""

    def __init__(self, page, base):
        self.page = page
        self.base = base
        self.errors = []
        page.on("pageerror", lambda e: self.errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: self.errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

    def open(self, path=""):
        self.page.goto(self.base + path)
        self.page.wait_for_function("window.__foodtallyBooted === true")
        return self

    def tab(self, name):
        self.page.click(f"#tabbar [data-tab={name}]")

    def state(self):
        return self.page.evaluate("JSON.parse(JSON.stringify(window.__foodtally.state))")

    def open_add(self, meal=""):
        sel = f"[data-action=add-food][data-meal='{meal}']" if meal else ".round-btn[data-action=add-food]"
        self.page.click(sel)
        self.page.wait_for_selector("#food-search")

    def search(self, text):
        self.page.fill("#food-search", text)

    def pick(self, name, section=None):
        self.page.locator("#add-results [data-action=pick-food]", has_text=name).first.click()
        self.page.wait_for_selector("#log-qty")

    def primary(self):
        return self.page.locator("#sheet-primary")

    def sheet_closed(self):
        self.page.wait_for_function("!document.body.classList.contains('sheet-open')")

    def kcal_total(self):
        return round(self.page.evaluate(
            "(() => { const s = window.__foodtally.state; return s.entries.length; })()"))

    def assert_no_errors(self, allow=()):
        bad = [e for e in self.errors if not any(a in e for a in allow)]
        assert not bad, "\n".join(bad)


@pytest.fixture
def context(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block", locale="en-US",
                              timezone_id="America/New_York")
    yield ctx
    ctx.close()


@pytest.fixture
def app(context, server):
    page = context.new_page()
    # Never call the real USDA API from tests: default to "no results"; tests override this.
    page.route("https://api.nal.usda.gov/**", lambda r: fulfill_json(r, {"foods": []}))
    a = App(page, server.url)
    yield a


USDA_FIXTURE = json.loads((FIXTURES / "usda-search.json").read_text())


def usda_route(handler):
    """Wraps a handler(route, query) for api.nal.usda.gov requests."""
    from urllib.parse import parse_qs, urlparse

    def _route(route):
        q = parse_qs(urlparse(route.request.url).query).get("query", [""])[0]
        handler(route, q)

    return _route


def slow(route, server_url, ms):
    """Waits ms milliseconds (on the test server) while letting Playwright keep working."""
    try:
        route.fetch(url=f"{server_url}__delay?ms={ms}")
    except Exception:  # the page may have cancelled the request meanwhile
        pass


def fulfill_json(route, body, status=200):
    route.fulfill(status=status, content_type="application/json", body=json.dumps(body),
                  headers={"Access-Control-Allow-Origin": "*"})
