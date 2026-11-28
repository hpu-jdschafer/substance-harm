"""Seeds the local test backend with a realistic simulated class and screenshots every
instructor screen at projector sizes. Usage: python3 test/reveal_shots.py [--all-skip-kratom]"""
import json, os, random, subprocess, sys, time, urllib.request, uuid
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "test", "screenshots")
os.makedirs(OUT, exist_ok=True)
PORT = 8771
BASE = f"http://localhost:{PORT}"
ALL_SKIP_KRATOM = "--all-skip-kratom" in sys.argv
random.seed(5)

# Plausible student perceptions (user, others), not real data
TYPICAL = {"heroin_fentanyl": (9.5, 8.5), "methamphetamine": (9, 8.5), "cocaine": (8, 6.5), "alcohol": (6.5, 7),
           "cigarettes": (6.5, 5), "vapes": (5.5, 4), "pouches": (4, 2), "cannabis_smoked": (3.5, 2.5),
           "thc_edibles": (3, 2), "benzodiazepines": (6, 4), "mdma": (6.5, 4), "psilocybin": (4.5, 2.5),
           "lsd": (6, 3.5), "kratom": (5, 3), "anabolic_steroids": (6, 3)}

def post(p):
    req = urllib.request.Request(BASE + "/exec", data=json.dumps(p).encode(), headers={"Content-Type": "text/plain"})
    return json.loads(urllib.request.urlopen(req).read())

srv = subprocess.Popen(["node", os.path.join(ROOT, "test", "server.js"), str(PORT)], stdout=subprocess.DEVNULL)
time.sleep(1)
try:
    sid = json.loads(urllib.request.urlopen(BASE + "/exec?action=config").read())["sessionId"]
    ids = list(TYPICAL)
    for i in range(18):
        r = {}
        for k, (u, o) in TYPICAL.items():
            skip = (k == "kratom" and (ALL_SKIP_KRATOM or i % 2 == 0)) or (k == "anabolic_steroids" and i == 3)
            clamp = lambda x: max(0, min(10, round(x + random.gauss(0, 1.6))))
            r[k] = {"skip": True} if skip else {"u": clamp(u), "o": clamp(o)}
        assert post({"action": "submit", "sessionId": sid, "submissionId": str(uuid.uuid4()), "order": random.sample(ids, len(ids)), "ratings": r})["ok"]
    with sync_playwright() as p:
        b = p.chromium.launch()
        for w, h in [(1920, 1080), (1280, 720)]:
            pg = b.new_context(viewport={"width": w, "height": h}).new_page()
            pg.goto(BASE + "/instructor.html"); pg.fill("#pc", "test-passcode-123"); pg.click("button[type=submit]")
            pg.wait_for_selector("#count"); time.sleep(1)
            tag = f"{w}" + ("-gap" if ALL_SKIP_KRATOM else "")
            pg.screenshot(path=f"{OUT}/r{tag}-0-collect.png")
            pg.keyboard.press("ArrowRight"); pg.wait_for_selector("svg.radar"); pg.screenshot(path=f"{OUT}/r{tag}-1-web-user.png")
            pg.click("[data-dim=others]"); pg.screenshot(path=f"{OUT}/r{tag}-1-web-others.png")
            pg.click("[data-view=bars]"); pg.screenshot(path=f"{OUT}/r{tag}-1-bars-others.png")
            pg.click("[data-dim=user]"); pg.keyboard.press("ArrowRight"); pg.wait_for_selector("svg.radar")
            pg.screenshot(path=f"{OUT}/r{tag}-2-compare-user.png")
            pg.click("[data-dim=others]"); pg.screenshot(path=f"{OUT}/r{tag}-2-compare-others.png")
            pg.click("[data-dim=user]"); pg.keyboard.press("ArrowRight"); pg.wait_for_selector(".plist")
            pg.screenshot(path=f"{OUT}/r{tag}-3-challenge-user.png")
            pg.click("[data-act=details]"); time.sleep(0.3); pg.screenshot(path=f"{OUT}/r{tag}-3-details.png")
            pg.keyboard.press("Escape"); pg.keyboard.press("ArrowRight"); time.sleep(0.3)
            pg.screenshot(path=f"{OUT}/r{tag}-4-connect.png")
            overflow = pg.evaluate("document.documentElement.scrollWidth > innerWidth")
            print(w, h, "horizontal overflow:", overflow)
        res = post({"action": "results", "passcode": "test-passcode-123"})
        print(json.dumps({k: (v["n"], v["user"], v["others"]) for k, v in res["substances"].items()}))
        b.close()
finally:
    srv.terminate()
