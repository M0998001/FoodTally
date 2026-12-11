"""Persistence: failed writes, corrupt storage, migration from version 1, backup and restore."""
import json

from conftest import FIXTURES

V1 = (FIXTURES / "v1-data.json").read_text()

BREAK_WRITES = """() => {
  window.__realPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function () {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  };
}"""
FIX_WRITES = "() => { IDBObjectStore.prototype.put = window.__realPut; }"


def test_failed_write_shows_error_keeps_input_and_no_false_success(app):
    app.open()
    app.open_add()
    app.search("apple")
    app.pick("Apple")
    app.page.fill("#log-qty", "3")
    app.page.evaluate(BREAK_WRITES)
    app.primary().click()
    app.page.wait_for_selector("#toast.show.error")
    assert "full" in app.page.inner_text("#toast")
    assert "Added" not in app.page.inner_text("#toast")
    assert app.page.is_visible("#log-qty"), "form stays open"
    assert app.page.input_value("#log-qty") == "3", "typed amount kept"
    assert app.state()["entries"] == []
    app.page.evaluate(FIX_WRITES)
    app.primary().click()
    app.sheet_closed()
    assert len(app.state()["entries"]) == 1
    app.page.reload()
    app.page.wait_for_function("window.__foodtallyBooted === true")
    assert len(app.state()["entries"]) == 1


def test_failed_setting_save_does_not_pretend(app):
    app.open()
    app.tab("settings")
    app.page.evaluate(BREAK_WRITES)
    app.page.fill("#goal-kcal", "2500")
    app.page.locator("#goal-kcal").dispatch_event("change")
    app.page.wait_for_selector("#toast.show.error")
    assert app.page.input_value("#goal-kcal") == "2000", "shows the real saved value"


def write_idb_state(page, value_js):
    page.evaluate(
        """(valueJs) => new Promise((resolve, reject) => {
          const req = indexedDB.open('foodtally', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('kv');
          req.onsuccess = () => {
            const tx = req.result.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(eval(valueJs), 'state');
            tx.oncomplete = () => { req.result.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
          };
        })""",
        value_js,
    )


def read_idb_state(page):
    return page.evaluate(
        """() => new Promise((resolve) => {
          const req = indexedDB.open('foodtally', 1);
          req.onsuccess = () => {
            const g = req.result.transaction('kv').objectStore('kv').get('state');
            g.onsuccess = () => { req.result.close(); resolve(g.result); };
          };
        })"""
    )


def test_corrupt_storage_shows_recovery_and_is_not_overwritten(app):
    app.open()
    write_idb_state(app.page, "({ schema: 99, garbage: true })")
    app.page.reload()
    app.page.wait_for_selector("text=couldn’t be read")
    assert app.page.is_hidden("#tabbar")
    assert read_idb_state(app.page) == {"schema": 99, "garbage": True}, "data left untouched"
    # Start fresh keeps a copy.
    app.page.once("dialog", lambda d: d.accept())
    app.page.click("[data-action=recovery-fresh]")
    app.page.wait_for_selector("h1:has-text('Today')")
    keys = app.page.evaluate("""() => new Promise((resolve) => {
      const req = indexedDB.open('foodtally', 1);
      req.onsuccess = () => { const k = req.result.transaction('kv').objectStore('kv').getAllKeys(); k.onsuccess = () => resolve(k.result); };
    })""")
    assert any(str(k).startswith("unreadable-") for k in keys)


def test_corrupt_version1_data_is_not_replaced(app):
    app.open()
    app.page.evaluate("indexedDB.deleteDatabase('foodtally')")
    app.page.evaluate("localStorage.setItem('foodtally.v1', '{\"version\":1, broken')")
    app.page.reload()
    app.page.wait_for_selector("text=couldn’t be read")
    assert app.page.evaluate("localStorage.getItem('foodtally.v1')") == '{"version":1, broken'


def test_version1_data_migrates_with_same_totals(app):
    app.open()
    app.page.evaluate("indexedDB.deleteDatabase('foodtally')")
    app.page.evaluate("(t) => localStorage.setItem('foodtally.v1', t)", V1)
    app.page.reload()
    app.page.wait_for_function("window.__foodtallyBooted === true && window.__foodtally.state.entries.length === 4")
    v1 = json.loads(V1)
    total = app.page.evaluate("""() => window.__foodtally.state.entries.reduce((s, e) =>
      s + (e.kcalOverride != null ? e.kcalOverride : e.ref.n.kcal * e.qty), 0)""")
    assert abs(total - sum(e["n"]["kcal"] for e in v1["entries"])) < 1e-6
    s = app.state()
    assert s["goals"][0]["kcal"] == 1800
    assert len(s["weights"]) == 2 and len(s["customFoods"]) == 1
    assert app.page.evaluate("localStorage.getItem('foodtally.v1')") == V1, "original kept"


def test_backup_restore_preview_and_invalid_file(app, tmp_path):
    app.open()
    app.open_add()
    app.search("apple")
    app.pick("Apple")
    app.primary().click()
    app.sheet_closed()
    app.tab("settings")
    with app.page.expect_download() as dl:
        app.page.click("[data-action=backup]")
    path = tmp_path / "backup.json"
    dl.value.save_as(path)
    backup = json.loads(path.read_text())
    assert backup["app"] == "FoodTally" and len(backup["data"]["entries"]) == 1
    app.page.wait_for_function("window.__foodtally.state.meta.lastBackupAt > 0")
    assert "Never" not in app.page.inner_text("[data-action=backup]")

    # Invalid file is rejected and nothing changes.
    bad = tmp_path / "bad.json"
    bad.write_text('{"hello": 1}')
    app.page.set_input_files("#restore-input", str(bad))
    app.page.wait_for_selector("#toast.show.error")
    assert len(app.state()["entries"]) == 1

    # Restoring a version-1 backup shows a preview before replacing.
    v1file = tmp_path / "v1.json"
    v1file.write_text(V1)
    app.page.set_input_files("#restore-input", str(v1file))
    app.page.wait_for_selector("text=Replace all data")
    assert "4" in app.page.inner_text(".sheet-body")
    app.page.click("[data-action=restore-confirm]")
    app.sheet_closed()
    assert len(app.state()["entries"]) == 4
    # A snapshot of the previous data was kept.
    app.page.click("[data-action=snapshots]")
    assert "Before restore" in app.page.inner_text(".sheet-body")
