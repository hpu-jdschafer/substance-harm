"""End-to-end test against test/server.js (Apps Script code running on in-memory fakes).
Simulates 18 students on phone-sized browsers plus the rehearsal/reset and weak-connection cases.
Usage: python3 test/e2e.py   (starts and stops the server itself)"""
import json, os, random, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

PORT = 8765
BASE = f"http://localhost:{PORT}"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "test", "screenshots")
os.makedirs(SHOTS, exist_ok=True)
PASS = "test-passcode-123"
random.seed(11)
results = []

def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail else ""))

def api(payload):
    req = urllib.request.Request(BASE + "/exec", data=json.dumps(payload).encode(), headers={"Content-Type": "text/plain"})
    return json.loads(urllib.request.urlopen(req).read())

def state():
    return json.loads(urllib.request.urlopen(BASE + "/__state").read())

def set_value(page, dim, v):
    box = page.locator(f".scale[data-dim={dim}] .track").bounding_box()
    x = box["x"] + max(1, min(box["width"] - 1, box["width"] * v / 10))
    page.mouse.click(x, box["y"] + box["height"] / 2)

def rate_current(page, plan):
    name = page.locator("h2.substance").inner_text().replace(" ", " ")
    if plan.get(name) == "skip":
        page.click("[data-act=skip]")
    else:
        u, o = plan.get(name, (random.randint(0, 10), random.randint(0, 10)))
        set_value(page, "u", u); set_value(page, "o", o)
    return name

def run_student(browser, plan=None, shots=False, drop_first=False, ctx=None):
    plan = plan or {}
    own = ctx is None
    ctx = ctx or browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(BASE + "/")
    page.wait_for_selector("[data-act=start]")
    if shots: page.screenshot(path=f"{SHOTS}/1-intro.png", full_page=True)
    page.click("[data-act=start]")
    for i in range(15):
        page.wait_for_selector("h2.substance")
        if shots and i == 0: page.screenshot(path=f"{SHOTS}/2-rate-unset.png", full_page=True)
        rate_current(page, plan)
        if shots and i == 0: page.screenshot(path=f"{SHOTS}/3-rate-set.png", full_page=True)
        page.click("[data-act=next]")
    page.wait_for_selector("[data-act=submit]")
    if shots: page.screenshot(path=f"{SHOTS}/4-review.png", full_page=True)
    if drop_first: urllib.request.urlopen(BASE + "/__fault?drop=1")
    page.click("[data-act=submit]")
    page.wait_for_selector(".done-mark", timeout=20000)
    if shots: page.screenshot(path=f"{SHOTS}/5-done.png", full_page=True)
    sub_id = page.evaluate("JSON.parse(localStorage.getItem('ph3020-substance-harm-v1')).submissionId")
    if own: ctx.close()
    return page, sub_id

server = subprocess.Popen(["node", os.path.join(ROOT, "test", "server.js"), str(PORT)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
time.sleep(1.2)
try:
    with sync_playwright() as p:
        browser = p.chromium.launch()

        # 1. Rehearsal on device A, then reset, then the same device joins the live session.
        ctxA = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        pageA, rehearsal_id = run_student(browser, ctx=ctxA, shots=True)
        check("rehearsal submission counted", api({"action": "status", "passcode": PASS})["count"] == 1)
        pageA.reload(); pageA.wait_for_selector(".done-mark")
        check("refresh after submit shows confirmation, not a second form", pageA.locator(".done-mark").count() == 1)
        r = api({"action": "reset", "passcode": PASS, "confirm": "RESET"})
        check("reset archives rehearsal and starts new session", r["ok"] and r["archived"] == 1)
        check("reset without confirmation is refused", not api({"action": "reset", "passcode": PASS})["ok"])
        pageA.close()
        pageA2, live_id_A = run_student(browser, ctx=ctxA)
        check("rehearsal device can join the live session", api({"action": "status", "passcode": PASS})["count"] == 1)
        check("live submission uses a new submission ID", live_id_A != rehearsal_id)
        ctxA.close()

        # 2. Weak connection: server saves the first attempt but the reply is lost; the client retries.
        _, idB = run_student(browser, drop_first=True)
        rows = [row for row in state()["responses"][1:] if row and row[2] == idB]
        check("dropped-reply retry is counted once", len(rows) == 1 and api({"action": "status", "passcode": PASS})["count"] == 2, f"rows for device={len(rows)}")

        # 3. Refresh mid-activity keeps order and answers; tapping the far left records an explicit 0.
        ctxC = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        pc = ctxC.new_page(); pc.goto(BASE + "/"); pc.click("[data-act=start]")
        pc.wait_for_selector("h2.substance")
        check("Next is disabled before both ratings", pc.locator("[data-act=next]").is_disabled())
        set_value(pc, "u", 0)
        check("Next still disabled with one rating", pc.locator("[data-act=next]").is_disabled())
        set_value(pc, "o", 0)
        check("explicit zero on both enables Next", not pc.locator("[data-act=next]").is_disabled())
        first = pc.locator("h2.substance").inner_text()
        pc.click("[data-act=next]")
        for _ in range(4):
            rate_current(pc, {}); pc.click("[data-act=next]")
        before = pc.evaluate("localStorage.getItem('ph3020-substance-harm-v1')")
        on_screen = pc.locator("h2.substance").inner_text()
        pc.reload(); pc.wait_for_selector("h2.substance")
        check("refresh resumes on the same substance", pc.locator("h2.substance").inner_text() == on_screen)
        after = json.loads(pc.evaluate("localStorage.getItem('ph3020-substance-harm-v1')"))
        b = json.loads(before)
        check("order preserved across refresh", b["order"] == after["order"])
        check("answers preserved across refresh", b["ratings"] == after["ratings"] and after["ratings"][b["order"][0]] == {"u": 0, "o": 0, "skip": False})
        check("returns to the substance they were on", after["idx"] == 5)
        for _ in range(10):
            rate_current(pc, {}); pc.click("[data-act=next]")
        pc.wait_for_selector("[data-act=submit]")
        # Edit from review, then submit
        pc.locator(".review button").nth(0).click(); pc.wait_for_selector("h2.substance")
        check("editing from review shows 'Back to review'", pc.locator("[data-act=next]").inner_text() == "Back to review")
        set_value(pc, "u", 3); pc.click("[data-act=next]"); pc.wait_for_selector("[data-act=submit]")
        pc.click("[data-act=submit]"); pc.wait_for_selector(".done-mark")
        ctxC.close()

        # 4. Fifteen more students (18 total). Several don't know kratom; one skips several items.
        orders = set()
        for i in range(15):
            plan = {}
            if i % 2 == 0: plan["Kratom"] = "skip"
            if i == 3:
                for n in ["Kratom", "Anabolic steroids", "Pouches (nicotine)"]: plan[n] = "skip"
            _, sid = run_student(browser, plan=plan)
        st = state()
        live = [r for r in st["responses"][1:] if r and r[1] == st["props"]["SESSION_ID"]]
        for r in live: orders.add(r[3])
        check("18 live submissions recorded", len(live) == 18, f"{len(live)}")
        check("orders are randomized per student", len(orders) >= 15, f"{len(orders)} distinct orders")

        res = api({"action": "results", "passcode": PASS})
        k = res["substances"]["kratom"]
        check("skipped ratings excluded from averages; n reported", res["count"] == 18 and k["n"] + k["skipped"] == 18 and k["skipped"] == 9, json.dumps(k))
        check("averages are on the 0-10 scale", all(v["user"] is None or 0 <= v["user"] <= 10 for v in res["substances"].values()))
        ex = api({"action": "export", "passcode": PASS})
        lines = ex["csv"].split("\r\n")
        check("CSV export has header + 18 rows", len(lines) == 19 and lines[0].startswith("received_at_hst"), f"{len(lines)} lines")

        # 5. Security checks
        check("wrong passcode is refused", api({"action": "status", "passcode": "nope"})["error"] == "bad_passcode")
        check("student cannot read results without passcode", not api({"action": "results"})["ok"])
        bad = api({"action": "submit", "sessionId": st["props"]["SESSION_ID"], "submissionId": "abcdefgh-1234", "order": [], "ratings": {}})
        check("malformed submission rejected", bad["error"] == "invalid")

        # 6. Instructor collecting screen at projector size
        ictx = browser.new_context(viewport={"width": 1920, "height": 1080})
        ip = ictx.new_page(); ip.goto(BASE + "/instructor.html")
        ip.fill("#pc", PASS); ip.click("button[type=submit]")
        ip.wait_for_selector("#count"); time.sleep(1)
        check("instructor view shows live count", ip.locator("#count").inner_text() == "18")
        ip.screenshot(path=f"{SHOTS}/6-instructor-collecting.png")
        ictx.close()
        browser.close()
finally:
    server.terminate()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
