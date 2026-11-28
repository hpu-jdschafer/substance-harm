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
SUBS = json.load(open(os.path.join(ROOT, "data", "substances.json")))
SURVEY = SUBS["surveyOrder"]
CHART = {s["id"]: s["chartLabel"] for s in SUBS["substances"]}
CHART_LABELS = list(CHART.values())
STUDENT = [("Alcohol", "Beer, wine, and liquor"), ("Nicotine vapes", "Electronic cigarettes (e-cigarettes)"),
           ("Nicotine cigarettes", "Smoking cigarettes, loose tobacco"), ("Nicotine pouches", "Oral nicotine pouches, e.g., ZYN"),
           ("Cocaine", "Snorting powdered cocaine"), ("Heroin/fentanyl", "Illicit opioids, misuse of prescription opioids"),
           ("Methamphetamine", "Meth, crystal meth, ice"), ("MDMA/ecstasy", "Pills, powder, disco biscuits"),
           ("Psilocybin", "Magic mushrooms, shrooms"), ("LSD", "Acid (tabs, drops)"),
           ("Cannabis (smoked)", "Marijuana plant (joints, bowls, bong rips)"), ("Cannabis edibles", "THC-infused foods, e.g., gummies"),
           ("Kratom", "Plant-based substance sold as powders, capsules, or teas"), ("Benzodiazepines", "Xanax, Valium, etc."),
           ("Anabolic steroids", "Performance-enhancing drugs used in bodybuilding and sports (doping)")]
LOCKED = {"heroin_fentanyl": (10, 8.5, 10), "methamphetamine": (9, 8.5, 10), "alcohol": (8, 10, 2), "cocaine": (7, 6, 10),
          "cigarettes": (6, 8, 2), "benzodiazepines": (4.5, 2.5, 6), "anabolic_steroids": (3, 1.5, 6), "cannabis_smoked": (3, 4.5, 4),
          "vapes": (3, 3, 2), "kratom": (2.5, 1.5, 1), "mdma": (2.5, 1.5, 10), "thc_edibles": (2.5, 4, 6), "pouches": (1.5, 1, 2),
          "lsd": (1, 0.5, 10), "psilocybin": (1, 0.5, 10)}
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
    seen = []
    for i in range(15):
        page.wait_for_selector("h2.substance")
        if shots:
            seen.append((page.inner_text("h2.substance").replace("\u00a0", " "), page.inner_text(".subst-desc").replace("\u00a0", " ")))
            if i == 0:
                check("both sliders start with no rating", page.locator(".track.unset").count() == 2 and page.inner_text(".scale[data-dim=u] .scale-value") == "Select a rating")
                check("no 'don't know' option on rating screens", "know enough" not in page.content())
                set_value(page, "u", 4); set_value(page, "o", 7)
                page.click("[data-act=defs]"); page.wait_for_selector(".sheet")
                check("definitions match the finalized wording", "Harm to an individual’s health and well-being." in page.inner_text(".sheet").replace("\u00a0", " ") and "Harm caused to society as a whole." in page.inner_text(".sheet").replace("\u00a0", " "))
                page.keyboard.press("Tab"); page.keyboard.press("Tab")
                check("Tab stays inside the definitions dialog", page.evaluate("document.querySelector('.sheet').contains(document.activeElement)"))
                page.keyboard.press("Escape"); page.wait_for_selector(".sheet", state="detached")
                check("Escape closes definitions and returns focus to the Definitions button", page.evaluate("document.activeElement.dataset.act") == "defs")
                page.click("[data-act=defs]"); page.wait_for_selector(".sheet")
                page.click("[data-act=close-defs-btn]")
                check("Close also returns focus to the Definitions button", page.evaluate("document.activeElement.dataset.act") == "defs")
                check("opening definitions does not change ratings", page.inner_text(".scale[data-dim=u] .scale-value").startswith("4") and page.inner_text(".scale[data-dim=o] .scale-value").startswith("7"))
        if shots and i == 0: page.screenshot(path=f"{SHOTS}/2-rate-unset.png", full_page=True)
        rate_current(page, plan)
        if shots and i == 0: page.screenshot(path=f"{SHOTS}/3-rate-set.png", full_page=True)
        page.click("[data-act=next]")
    page.wait_for_selector("[data-act=submit]")
    if shots:
        check("student labels and descriptions match the finalized list, in order", seen == STUDENT, str(seen[:2]))
        rev = [n.replace("\u00a0", " ") for n in page.eval_on_selector_all(".review .name", "els => els.map(e => e.textContent)")]
        check("review follows the survey order", rev == [s[0] for s in STUDENT])
        check("review shows all 30 ratings", page.locator(".review .v").count() == 30 and "–" not in "".join(page.eval_on_selector_all(".review .v", "els => els.map(e => e.textContent)")))
        page.screenshot(path=f"{SHOTS}/4-review.png", full_page=True)
    if drop_first: urllib.request.urlopen(BASE + "/__fault?drop=1")
    page.click("[data-act=submit]")
    page.wait_for_selector(".done-mark", timeout=20000)
    if shots: page.screenshot(path=f"{SHOTS}/5-done.png", full_page=True)
    sub_id = page.evaluate("JSON.parse(localStorage.getItem('ph3020-substance-harm-v2')).submissionId")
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
        before = pc.evaluate("localStorage.getItem('ph3020-substance-harm-v2')")
        on_screen = pc.locator("h2.substance").inner_text()
        pc.reload(); pc.wait_for_selector("h2.substance")
        check("refresh resumes on the same substance", pc.locator("h2.substance").inner_text() == on_screen)
        after = json.loads(pc.evaluate("localStorage.getItem('ph3020-substance-harm-v2')"))
        b = json.loads(before)
        check("order preserved across refresh", b["order"] == after["order"])
        check("answers preserved across refresh", b["ratings"] == after["ratings"] and after["ratings"][b["order"][0]] == {"u": 0, "o": 0})
        check("returns to the substance they were on", after["idx"] == 5)
        for _ in range(10):
            rate_current(pc, {}); pc.click("[data-act=next]")
        pc.wait_for_selector("[data-act=submit]")
        # Edit from review, then submit
        pc.locator(".review button").nth(0).click(); pc.wait_for_selector("h2.substance")
        check("editing from review shows 'Back to review'", pc.locator("[data-act=next]").inner_text() == "Back to review")
        check("editing from review has no competing Back button", pc.locator("[data-act=back]").count() == 0)
        check("editing shows the previously selected values", pc.locator(".scale[data-dim=u] .scale-value").inner_text().startswith("0"))
        set_value(pc, "u", 3); pc.click("[data-act=next]"); pc.wait_for_selector("[data-act=submit]")
        pc.click("[data-act=submit]"); pc.wait_for_selector(".done-mark")
        ctxC.close()

        # 4. Fifteen more students (18 total).
        orders = set()
        for i in range(15):
            _, sid = run_student(browser)
        st = state()
        live = [r for r in st["responses"][1:] if r and r[1] == st["props"]["SESSION_ID"]]
        for r in live: orders.add(r[3])
        check("18 live submissions recorded", len(live) == 18, f"{len(live)}")
        check("every student gets the same fixed survey order", orders == {"|".join(SURVEY)}, f"{len(orders)} distinct orders")

        res = api({"action": "results", "passcode": PASS})
        check("every substance has all 18 ratings", res["count"] == 18 and all(v["n"] == 18 for v in res["substances"].values()))
        # Averages match the raw rows, joined by substance id
        hdr = st["responses"][0]
        ok_avg = True
        for sid_ in SURVEY:
            for dim, col in (("user", sid_ + "_user"), ("others", sid_ + "_others")):
                vals = [float(r[hdr.index(col)]) for r in live]
                if abs(sum(vals) / len(vals) - res["substances"][sid_][dim]) > 0.01: ok_avg = False
        check("class averages match the raw responses for every substance", ok_avg)
        skip_try = api({"action": "submit", "sessionId": st["props"]["SESSION_ID"], "submissionId": "skiptest-1234",
                        "order": SURVEY, "ratings": {k: ({"skip": True} if k == "kratom" else {"u": 1, "o": 1}) for k in SURVEY}})
        check("a submission with a missing rating is rejected", skip_try.get("error") == "invalid")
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
        bench = json.load(open(os.path.join(ROOT, "data", "benchmark.json")))["values"]
        check("locked benchmark values unchanged", {k: (v["user"], v["society"], v["law"]) for k, v in bench.items()} == LOCKED)
        ip.keyboard.press("ArrowRight"); ip.wait_for_selector("svg.radar")
        ids_drawn = ip.eval_on_selector_all("svg.radar text.lab", "els => els.map(e => e.dataset.id)")
        first_lines = list(dict.fromkeys(ids_drawn))
        expected = sorted(SURVEY, key=lambda k: (-LOCKED[k][0], SURVEY.index(k)))
        exp_first = expected
        check("spokes run clockwise from highest to lowest harm to the user", first_lines == exp_first, " | ".join(first_lines))
        check("screen 1 shows only the class series", ip.locator("svg.radar .series").count() == 1 and ip.locator("svg.radar .series.class.user").count() == 1)
        ip.keyboard.press("ArrowRight"); ip.wait_for_selector("svg.gap")
        bars = ip.eval_on_selector_all("svg.gap text.bval", "els => els.map(e => e.textContent)")
        names = ip.eval_on_selector_all("svg.gap text.blab", "els => els.map(e => e.textContent)")
        byname = {(CHART[k].split(" (")[0] if (" (" in CHART[k] and len(CHART[k]) > 20) else CHART[k]): k for k in SURVEY}
        gaps = {k: res["substances"][k]["user"] - LOCKED[k][0] for k in SURVEY}
        shown = [float(b.replace("−", "-").replace("+", "")) for b in bars]
        check("perception gaps equal class average minus estimate", all(abs(shown[i] - round(gaps[byname[n]], 1)) < 0.051 for i, n in enumerate(names)))
        check("perception gaps sorted from most negative to most positive", shown == sorted(shown))
        ip.keyboard.press("ArrowRight"); ip.keyboard.press("ArrowRight"); ip.keyboard.press("ArrowRight"); ip.wait_for_selector("svg.radar")
        check("screen 5 has no class lines", ip.locator("svg.radar .series.class").count() == 0)
        ip.keyboard.press("ArrowRight"); ip.wait_for_selector("svg.radar .policy")
        check("screen 6 adds one law sector per substance", ip.locator("svg.radar .policy .sector").count() == 15)
        check("no blue or green area shading anywhere", ip.locator("svg.radar polygon").count() == 0)
        ictx.close()
        browser.close()
finally:
    server.terminate()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
