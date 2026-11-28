"""Seeds the local test backend with a SIMULATED class (18 students) and screenshots the
collecting screen and all six reveal screens at 1920x1080 and 1280x720.
Also checks that nothing spills outside the stage. Usage: python3 test/reveal_shots.py [outdir]"""
import json, os, random, subprocess, sys, time, urllib.request, uuid
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "test", "screenshots")
os.makedirs(OUT, exist_ok=True)
PORT = 8771
BASE = f"http://localhost:{PORT}"
random.seed(5)

# Plausible student perceptions (user, society) for the preview only, not real data
TYPICAL = {"heroin_fentanyl": (9.5, 8.5), "methamphetamine": (9, 8.5), "cocaine": (8, 6.5), "alcohol": (6.5, 7),
           "cigarettes": (6.5, 5), "vapes": (5.5, 4), "pouches": (4, 2), "cannabis_smoked": (3.5, 2.5),
           "thc_edibles": (3, 2), "benzodiazepines": (6, 4), "mdma": (6.5, 4), "psilocybin": (4.5, 2.5),
           "lsd": (6, 3.5), "kratom": (5, 3), "anabolic_steroids": (6, 3)}

def post(p):
    req = urllib.request.Request(BASE + "/exec", data=json.dumps(p).encode(), headers={"Content-Type": "text/plain"})
    return json.loads(urllib.request.urlopen(req).read())

CHECK = """() => {
  const st = document.getElementById('stage'); if (!st) return [];
  const box = st.getBoundingClientRect(), bad = [];
  st.querySelectorAll('text, h1, h2, p, .key, .tier, .snav').forEach(e => {
    const r = e.getBoundingClientRect(); if (!r.width) return;
    if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) bad.push(e.textContent.slice(0, 40));
  });
  // radar labels must stay inside the chart area and not overlap the panel
  const panel = st.querySelector('.panel').getBoundingClientRect();
  st.querySelectorAll('svg.radar text').forEach(e => {
    const r = e.getBoundingClientRect(); if (!r.width) return;
    if (r.right > panel.left - 4 && r.bottom > panel.top && r.top < panel.bottom) bad.push('overlaps panel: ' + e.textContent);
  });
  // labels must not overlap each other
  const labs = [...st.querySelectorAll('svg.radar text.lab, svg.radar text.lab-sub, svg.radar text.tag')].map(e => [e.textContent, e.getBoundingClientRect()]);
  for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) {
    const a = labs[i][1], b = labs[j][1];
    if (a.left < b.right && b.left < a.right && a.top < b.bottom - 2 && b.top < a.bottom - 2) bad.push('label overlap: ' + labs[i][0] + ' / ' + labs[j][0]);
  }
  // panel content must end above the footer
  const foot = st.querySelector('.sfoot').getBoundingClientRect();
  const last = [...st.querySelectorAll('.panel *')].reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom), 0);
  if (last > foot.top) bad.push('panel runs into footer by ' + Math.round(last - foot.top) + 'px');
  return bad;
}"""

srv = subprocess.Popen(["node", os.path.join(ROOT, "test", "server.js"), str(PORT)], stdout=subprocess.DEVNULL)
time.sleep(1)
problems = []
try:
    sid = json.loads(urllib.request.urlopen(BASE + "/exec?action=config").read())["sessionId"]
    order = json.load(open(os.path.join(ROOT, "data", "substances.json")))["surveyOrder"]
    for i in range(18):
        clamp = lambda x: max(0, min(10, round(x + random.gauss(0, 1.6))))
        r = {k: {"u": clamp(u), "o": clamp(o)} for k, (u, o) in TYPICAL.items()}
        r["vapes"]["o"] = 3   # class average exactly equals the estimate (3.0): tests the exact-zero gap
        assert post({"action": "submit", "sessionId": sid, "submissionId": str(uuid.uuid4()), "order": order, "ratings": r})["ok"]
    with sync_playwright() as p:
        b = p.chromium.launch()
        for w, h in [(1920, 1080), (1280, 720)]:
            pg = b.new_context(viewport={"width": w, "height": h}).new_page()
            pg.emulate_media(reduced_motion="reduce")
            pg.goto(BASE + "/instructor.html"); pg.fill("#pc", "test-passcode-123"); pg.click("button[type=submit]")
            pg.wait_for_selector("#count"); time.sleep(1)
            pg.screenshot(path=f"{OUT}/{w}x{h}-0-collecting.png")
            for s in range(1, 7):
                pg.keyboard.press("ArrowRight"); pg.wait_for_selector("svg.radar"); time.sleep(0.3)
                pg.screenshot(path=f"{OUT}/{w}x{h}-{s}.png")
                for bad in pg.evaluate(CHECK): problems.append(f"{w}x{h} screen {s}: {bad}")
                if pg.evaluate("document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1"):
                    problems.append(f"{w}x{h} screen {s}: page scrolls")
            pg.keyboard.press("ArrowLeft"); pg.keyboard.press("ArrowLeft"); time.sleep(0.3)   # back to screen 4
            zero = pg.evaluate("""() => { const t=[...document.querySelectorAll('svg.gap text.blab')].find(e=>e.textContent==='Nicotine vapes');
              const y=+t.getAttribute('y'); const v=[...document.querySelectorAll('svg.gap text.bval')].find(e=>Math.abs(+e.getAttribute('y')-y)<1);
              const bars=[...document.querySelectorAll('svg.gap rect')].filter(r=>Math.abs(+r.getAttribute('y')+14+8-y)<1);
              return [v.textContent, bars.length]; }""")
            if zero != ["0.0", 0]: problems.append(f"{w}x{h}: exact-zero gap shows {zero}")
            pg.keyboard.press("ArrowRight"); pg.keyboard.press("ArrowRight"); time.sleep(0.3)
            # back and forward again: same screen, nothing changes
            pg.keyboard.press("ArrowLeft"); pg.keyboard.press("ArrowRight"); time.sleep(0.3)
        res = post({"action": "results", "passcode": "test-passcode-123"})
        print(json.dumps({k: (v["n"], round(v["user"], 2), round(v["others"], 2)) for k, v in res["substances"].items()}))
        b.close()
finally:
    srv.terminate()
print("LAYOUT PROBLEMS:" if problems else "Layout checks passed.", *problems, sep="\n")
