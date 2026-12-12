"""Interactive page for the mix-and-match learning paths, in the AYCE Digital
design language (aycedigital.asu.edu: FF Mark Pro, ASU gold, orange and the
deep-green network canvas) with NotebookLM-style mind maps.

Reads output/learning_paths/mix.json (the paths: catalogue, 0-1 relevance
scores and picks, from learning_paths_mix.py) and content.json (what each
course teaches according to its course plan, and the skill-coverage inputs,
from learning_paths_content.py). Writes:
  index.html                 the local page (served by the learning-paths launch config)
  learning_paths.html        the same page without a document skeleton
  learning_paths_print.html  the print edition, opened by learning_paths_pdf.py

No library; the data is embedded. The AYCE typeface (FF Mark Pro) is a licensed
font and is never shipped with the page: it is used where the reader has it
installed, and otherwise the page falls back to Figtree, the closest open
alternative, then Arial.
"""
from __future__ import annotations

import csv
import json
import random
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "learning_paths"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from learning_paths import AREA_COLOURS, SUBPATHS, in_path  # noqa: E402
from learning_paths_server import job_zones, onet_profiles, page_profile, profile_codes, student_profiles  # noqa: E402
M = json.load(open(OUT / "mix.json"))
CT = json.load(open(OUT / "content.json"))
TF = json.load(open(OUT / "task_fit.json"))["paths"]     # each path's O*NET occupations, weighted by postings
OCC, EXTRA = onet_profiles(), student_profiles()

SHORT = {"fullstack": "Full-Stack", "backend": "Backend", "qa": "QA / Test", "cloud": "Cloud Eng.",
         "itsupport": "IT Support", "analyst": "Data Analyst", "scientist": "Data Scientist", "engineer": "Data Eng.",
         "salesbd": "Sales & BD", "marketing": "Digital Mktg", "customer": "Customer Svc", "pm": "Project Mgr",
         "ba": "Business Analyst", "finops": "Finance & Ops", "hr": "HR & Talent", "office": "Office Admin",
         "swgeneral": "Software (Gen.)", "banking": "Banking", "design": "Design", "media": "Writing & Media",
         "engconst": "Engineering", "hospitality": "Hospitality & Ops", "legal": "Legal", "social": "Social Impact",
         "biz_other": "Prof. Services"}

def lift(hex_: str, k: float = 0.42) -> str:
    r, g, b = (int(hex_[i:i + 2], 16) for i in (1, 3, 5))
    return "#%02X%02X%02X" % tuple(round(v + (255 - v) * k) for v in (r, g, b))


def area_postings() -> Counter:
    """Postings in at least one path of each career area, in the analysis. A posting that fits two paths of
    one area counts once in the area, as /api/learning-paths counts the live postings: the sum of the
    area's path counts would count it twice."""
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    out = Counter()
    for r in csv.DictReader(open(ROOT / "data" / "postings.csv")):
        out.update({sp["area"] for sp in SUBPATHS if in_path(sp, assign.get(r["id"]), r["title"])})
    return out


AREA_POSTINGS = area_postings()
AREAS = [{**a, "fill": AREA_COLOURS[a["key"]][0], "fg": AREA_COLOURS[a["key"]][1],
          "line": AREA_COLOURS[a["key"]][0] if AREA_COLOURS[a["key"]][1] != "#FFFFFF" else lift(AREA_COLOURS[a["key"]][0]),
          "postings": AREA_POSTINGS[a["key"]]}
         for a in M["areas"]]

data = {
    "postings": M["postings"],
    "mapped": json.load(open(ROOT / "output" / "after" / "findings.json"))["coverage"]["onet_occupation_identified"],
    "areas": AREAS,
    "catalog": [{**c, **CT["courses"][c["name"]]} for c in M["catalog"]],
    "stats": CT["stats"],
    "rules": M["rules"],
    "courseRecords": {"total": len(json.load(open(OUT / "course_data.json"))["units"]),
                      "added": len(json.load(open(OUT / "course_extraction_added.json"))["results"])},
    "onetSource": "O*NET 31.0 Database (August 2026), U.S. Department of Labor, Employment and Training Administration; CC BY 4.0",
    # Live job counts: the dashboard serves them at this path when the page is hosted by the dashboard app;
    # opened from a file or another server the request fails and the page shows the analysis snapshot.
    "live": {"url": "/api/learning-paths", "snapshot": "October 2026"},
    # The version faculty approved for students (faculty mode, /learning-paths/faculty). Served by the dashboard;
    # anywhere else the request fails and the page shows this generated selection, which is version 1.
    "published": {"url": "/api/learning-paths/published"},
    "paths": [{
        "key": p["key"], "area": p["area"], "name": p["name"], "short": SHORT[p["key"]], "postings": p["postings"],
        "occupations": p["occupations"][:4], "why": p["why"], "gap": p["gap"], "weak": p["weak_certificate"],
        "scores": {k: [round(v["score"], 2), v["basis"], v["hot"], v["task"], v["task_by"]] for k, v in p["scores"].items()},
        "picks": {t: [[x["name"], x["role"]] for x in v] for t, v in p["picks"].items()},
        "cov": CT["paths"][p["key"]]["skills"],
        "jz": p["job_zone"], "trend": p["trending"], "taskOccupations": TF[p["key"]]["occupations"],
    } for p in M["paths"]],
}
# What students read about each path's main occupations (in place of the skill-coverage figure, which faculty
# mode alone shows): O*NET 31.0's own description, tasks, tools, skills, knowledge, interests, work styles and
# preparation. A path faculty add or give new jobs gets its occupations' profiles from /api/learning-paths/profiles.
data["profiles"] = {c: page_profile(c, OCC, EXTRA) for p in data["paths"]
                    for c in profile_codes(p["taskOccupations"], p["occupations"], p["postings"])}
data["jobZones"] = job_zones()


def network_svg() -> str:
    """The hero graphic: a constellation in the AYCE manner, its labelled nodes the nine career areas."""
    rnd = random.Random(7)
    w, h = 560, 470
    labelled = [(300, 52), (452, 118), (140, 120), (322, 196), (88, 238), (470, 262), (238, 318), (420, 372), (140, 404)]
    pts = [(x, y) for x, y in labelled]
    while len(pts) < 46:
        x, y = rnd.uniform(24, w - 24), rnd.uniform(24, h - 24)
        if all((x - a) ** 2 + (y - b) ** 2 > 52 ** 2 for a, b in pts):
            pts.append((x, y))
    lines = set()
    for i, (x, y) in enumerate(pts):
        near = sorted(range(len(pts)), key=lambda j: (pts[j][0] - x) ** 2 + (pts[j][1] - y) ** 2)[1:4]
        for j in near:
            lines.add(tuple(sorted((i, j))))
    out = [f'<svg class="net" viewBox="0 0 {w} {h}" role="img" aria-label="Network of the nine career areas covered by the learning paths">']
    out += [f'<line x1="{pts[i][0]:.0f}" y1="{pts[i][1]:.0f}" x2="{pts[j][0]:.0f}" y2="{pts[j][1]:.0f}"/>' for i, j in sorted(lines)]
    colours = [a["line"] for a in data["areas"]]          # each labelled node in its career area's colour
    for k, (x, y) in enumerate(pts):
        if k < len(labelled):
            c = colours[k]
            out.append(f'<circle cx="{x}" cy="{y}" r="15" fill="{c}" opacity=".16"/><circle cx="{x}" cy="{y}" r="9" fill="none" stroke="{c}" stroke-width="2"/><circle cx="{x}" cy="{y}" r="5.5" fill="{c}"/>')
        else:
            out.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="4.5" class="dot"/>')
    for k, (a, (x, y)) in enumerate(zip(data["areas"], labelled)):
        label = a["name"].split(",")[0].split(" & ")[0]
        w2 = round(len(label) * 3.45 + 11)
        out.append(f'<g class="tag" transform="translate({x},{y + 24})"><rect x="{-w2}" y="-11" width="{2 * w2}" height="22" rx="3" fill="{a["fill"]}"/>'
                   f'<text text-anchor="middle" y="4" fill="{a["fg"]}">{label}</text></g>')
    out.append("</svg>")
    return "".join(out)


HTML = r"""<title>TEC Learning Paths</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800&display=swap">
<style>
/* AYCE Digital design language (aycedigital.asu.edu): FF Mark Pro; ASU gold #FFC627, orange #FF671B,
   maroon #8C1D40; deep green #0F2A23 for the network canvas; teal #2DD4BF; 1px #D0D0D0 card rules;
   999px pills; square tier labels. A single light theme, as on the AYCE site. */
@font-face{font-family:"AYCE Mark Pro";font-weight:300 400;src:local("Mark Pro"),local("MarkPro"),local("FF Mark Pro"),local("MarkPro-Regular")}
@font-face{font-family:"AYCE Mark Pro";font-weight:500 600;src:local("Mark Pro Medium"),local("MarkPro-Medium"),local("FF Mark Pro Medium")}
@font-face{font-family:"AYCE Mark Pro";font-weight:700 900;src:local("Mark Pro Bold"),local("MarkPro-Bold"),local("FF Mark Pro Bold")}
:root{
  --gold:#FFC627; --gold-soft:#FFF4D1; --orange:#FF671B; --maroon:#8C1D40; --teal:#2DD4BF; --teal-ink:#0B6B60;
  --green:#0F2A23; --green-2:#142A25; --green-3:#1E3932; --mint:#CAE0D9; --mint-2:#E6F3F1; --cream:#FFF8EC;
  --ink:#191919; --ink-2:#484848; --muted:#747474; --line:#D0D0D0; --line-2:#E8E8E8; --bg:#FFFFFF; --bg-2:#FAFAFA;
  --career:#2DD4BF; --found:#8C1D40; --employ:#FF671B; --cert:#FFC627; --orient:#191919; --course3:#1E6E5C; --trend:#7B4FD6; --elect:#8A8A8A; --onet:#3B6FB6;
  --font:"AYCE Mark Pro","Mark Pro","FF Mark Pro",Figtree,Arial,Helvetica,sans-serif;
  color-scheme:light;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/24px var(--font);-webkit-font-smoothing:antialiased}
button{font:inherit;color:inherit}
a{color:inherit}
h1,h2,h3,h4{margin:0;font-weight:700;text-wrap:balance}
p{margin:0}
.num{font-variant-numeric:tabular-nums}
.container{max-width:1200px;margin:0 auto;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
/* buttons, AYCE pills */
.pill{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:999px;font:700 14px/1.1 var(--font);padding:10px 18px;white-space:nowrap}
.pill.gold{background:var(--gold);color:var(--ink)}
.pill.gold:hover{background:#ffd457}
.pill.line{border:1px solid var(--orange);color:var(--ink);background:var(--bg)}
.pill.line:hover{background:#fff3ec}
.pill.ghost{border:1px solid var(--orange);color:#fff}
.pill.ghost:hover{background:rgba(255,103,27,.12)}
.pill.small{font-size:13px;padding:8px 14px}
.pill:focus-visible,.navlinks a:focus-visible,.faq-q:focus-visible{outline:2px solid var(--orange);outline-offset:3px}
.pill[disabled]{opacity:.45;cursor:default}
/* header */
.top{position:sticky;top:env(safe-area-inset-top,0px);z-index:30;background:var(--bg);border-bottom:1px solid var(--line-2)}
body::before{content:"";position:fixed;inset:0 0 auto;height:env(safe-area-inset-top,0px);z-index:31;background:var(--bg)}
.top .container{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:72px}
.brand{display:flex;align-items:center;gap:14px;text-decoration:none}
.brand .mark{font:700 22px/1 var(--font);letter-spacing:-.03em;color:var(--maroon)}
.brand .mark span{color:var(--ink)}
.brand .div{width:1px;height:30px;background:var(--line)}
.brand .sub{font:500 14px/1.2 var(--font);color:var(--ink-2);max-width:220px}
.top .acts{display:flex;gap:12px;align-items:center}
/* hero */
.hero{background:radial-gradient(1100px 520px at 72% 40%,#1c3a33 0%,var(--green) 62%),var(--green);color:#fff;overflow:hidden}
.hero .container{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:24px;align-items:center;padding-block:64px 72px}
.hero h1{font-size:clamp(30px,4.2vw,48px);line-height:1.3;letter-spacing:-.01em}
.hero h1 .hl{color:var(--gold)}
.hero p{font-size:18px;line-height:30px;color:#fff;margin-top:18px;max-width:560px}
.hero .cta{margin-top:30px;display:flex;gap:14px;flex-wrap:wrap}
.net{width:100%;height:auto;max-width:560px;justify-self:end}
.net line{stroke:#8FB3AE;stroke-opacity:.55;stroke-width:1.4}
.net .dot{fill:#8FB3AE}
.net .tag text{font:700 11px var(--font)}
/* on this page */
.onpage{background:var(--bg);border-bottom:1px solid var(--line-2)}
.onpage .container{display:flex;align-items:center;gap:28px;min-height:64px;overflow-x:auto}
.onpage b{font:700 14px var(--font);white-space:nowrap}
.navlinks{display:flex;gap:28px}
.navlinks a{font:500 15px var(--font);text-decoration:none;white-space:nowrap;padding:6px 0;border-bottom:2px solid transparent}
.navlinks a:hover{border-color:var(--gold)}
.onpage .pill{margin-left:auto}
/* section scaffolding */
section.band{padding-block:88px}
section.band.alt{background:var(--bg-2)}
.eyebrow{display:grid;gap:10px;justify-items:start}
.eyebrow svg{width:112px;height:20px}
.eyebrow span{font:700 24px/1.2 var(--font);color:var(--ink)}
.head{display:grid;gap:22px;max-width:980px}
.head h2{font-size:clamp(34px,5.4vw,60px);line-height:1.12;letter-spacing:-.03em}
.head .lead{font-size:18px;line-height:28px;color:var(--ink);max-width:860px}
.hl-gold{background:var(--gold);padding:0 .12em;box-decoration-break:clone;-webkit-box-decoration-break:clone}
/* tier journey */
.journey{margin-top:56px}
.tlabels{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;align-items:center;position:relative}
.tlabel{justify-self:start;background:var(--gold);color:var(--ink);font:700 16px/20px var(--font);padding:9px 12px;position:relative;z-index:1}
.tlabels::before{content:"";position:absolute;left:12%;right:10%;top:50%;border-top:1px dashed var(--ink);z-index:0}
.starthere{position:absolute;left:-74px;top:-16px;transform:rotate(-14deg);background:var(--orange);color:#fff;font:700 10px/1 var(--font);padding:6px 8px;border-radius:2px}
.tcards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;margin-top:26px}
.tcard{border:1px solid var(--line);padding:24px 16px 16px;display:grid;gap:18px;align-content:start}
.tcard h3{font-size:16px;line-height:24px;padding-bottom:22px;border-bottom:1px solid var(--line)}
.tcard p{font-size:14px;line-height:22px;color:var(--ink)}
.tpanel{border-radius:16px;padding:8px 24px;display:grid}
.tpanel.t1{background:#ECECEC}.tpanel.t2{background:var(--cream)}.tpanel.t3{background:#DCEBE6}
.tpanel .row{display:grid;grid-template-columns:22px minmax(0,1fr);gap:14px;align-items:start;padding:14px 0;border-top:1px solid rgba(0,0,0,.12);font-size:12.5px;line-height:16px}
.tpanel .row:first-child{border-top:0}
.tpanel .row b{display:block;font-weight:700}
.tpanel svg{width:18px;height:18px;stroke:var(--ink);fill:none;stroke-width:1.5}
.slots{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}
.slot{width:13px;height:13px;display:inline-block;flex:none}
.s-career{background:var(--career)}.s-foundation{background:var(--found)}.s-employability{background:var(--employ)}.s-certificate{background:var(--cert);outline:1px solid #c99400;outline-offset:-1px}.s-swapped{background:#fff;outline:1.5px dashed var(--ink-2);outline-offset:-1.5px}
.s-orientation{background:var(--orient)}.s-readiness{background:#fff;outline:1.5px solid var(--employ);outline-offset:-1.5px}.s-course{background:var(--course3)}.s-trending{background:var(--trend)}.s-elective{background:#fff;outline:1.5px solid var(--elect);outline-offset:-1.5px}.s-onet{background:var(--onet)}
.roles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px;margin-top:40px}
.role{display:grid;grid-template-columns:34px minmax(0,1fr);gap:14px;align-items:start}
.role i{width:34px;height:34px;border-radius:50%;display:block}
.role b{display:block;font:700 16px/22px var(--font)}
.role span{font-size:14px;line-height:21px;color:var(--ink-2)}
/* facts */
.facts{display:flex;flex-wrap:wrap;gap:12px 40px;margin-top:34px}
.fact b{display:block;font:700 36px/1.1 var(--font);letter-spacing:-.02em}
.fact span{font-size:14px;color:var(--ink-2)}
/* mind map workspace */
.workspace{display:grid;grid-template-columns:minmax(0,1fr) 400px;margin-top:40px;border:1px solid var(--line)}
.mapwrap{position:relative;min-width:0;display:grid;grid-template-rows:auto minmax(0,1fr)}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:12px 14px;background:var(--green-2);border-bottom:1px solid rgba(202,224,217,.18)}
.toolbar .pill.small{background:transparent;border:1px solid rgba(202,224,217,.5);color:#fff}
.toolbar .pill.small:hover{background:rgba(202,224,217,.12)}
.toolbar select{font:500 13px var(--font);border-radius:999px;border:1px solid rgba(202,224,217,.5);background:var(--green);color:#fff;padding:7px 12px;max-width:240px}
.toolbar .hint{margin-left:auto;font-size:12px;color:#cfe3dd}
.zoom{display:flex;gap:6px}
.zoom button{all:unset;cursor:pointer;width:30px;height:30px;border-radius:50%;border:1px solid rgba(202,224,217,.5);color:#fff;display:grid;place-items:center;font:700 16px/1 var(--font)}
.zoom button:hover{background:rgba(202,224,217,.12)}
.zoom button:focus-visible,.toolbar select:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;padding:10px 14px;background:var(--green);border-top:1px solid rgba(202,224,217,.18);font-size:12px;color:#E9F3F0}
.legend span{display:inline-flex;align-items:center;gap:6px}
/* the map */
.mm{position:relative;overflow:hidden;background:radial-gradient(rgba(202,224,217,.09) 1px,transparent 1.2px) 0 0/26px 26px,radial-gradient(900px 600px at 30% 30%,#18362f 0%,var(--green) 70%);cursor:grab;touch-action:none;height:640px}
.mm.dragging{cursor:grabbing}
.mm-stage{position:absolute;left:0;top:0;transform-origin:0 0}
.mm-edges{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.mm-edges path{fill:none;stroke:#9DC3BA;stroke-opacity:.62;stroke-width:1.6}
.mm-n{position:absolute;left:0;top:0;display:flex;align-items:center;width:max-content}
.mm-b{all:unset;box-sizing:border-box;cursor:pointer;display:grid;gap:2px;padding:9px 14px;border-radius:5px;font:700 14px/18px var(--font);color:#fff;background:#24443c;border:1px solid rgba(202,224,217,.28);max-width:300px;min-width:60px}
.mm-b .l{overflow-wrap:anywhere}
.mm-b .s{font:500 11.5px/15px var(--font);opacity:.85}
.mm-b:hover{filter:brightness(1.08)}
.mm-b:focus-visible{outline:2px solid var(--gold);outline-offset:3px}
.mm-n.sel .mm-b{box-shadow:0 0 0 3px var(--gold),0 6px 22px rgba(0,0,0,.35)}
/* faculty mode: a proposed change previewed on the map before it is approved */
.mm-n.lp-added .mm-b{outline:2px solid #4ADE80;outline-offset:2px}
.mm-n.lp-moved .mm-b{outline:2px dashed var(--gold);outline-offset:2px}
.mm-n.lp-removed .mm-b{opacity:.5;text-decoration:line-through;border-style:dashed}
.mm-n.lp-retired .mm-b{opacity:.55;border-style:dashed}
.mm-t{all:unset;cursor:pointer;box-sizing:border-box;margin-left:8px;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:var(--green);border:1px solid rgba(202,224,217,.6);color:#fff;flex:none}
.mm-t svg{width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:2.4;transition:transform .2s}
.mm-n.open .mm-t svg{transform:rotate(180deg)}
.mm-t:hover{background:#24443c}
.mm-t:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.k-root .mm-b{background:var(--gold);color:var(--ink);border-color:var(--gold);font-size:17px;line-height:22px;padding:12px 18px}
.k-area .mm-b{background:var(--green-3);font-size:15px}
.k-path .mm-b{background:#fff;color:var(--ink);border-color:#fff;max-width:290px}
.k-tier .mm-b{background:var(--gold);color:var(--ink);border-radius:0;border-color:var(--gold)}
.k-course .mm-b,.k-cert .mm-b{background:#fff;color:var(--ink);border:0;border-left:6px solid var(--career);max-width:330px}
.k-course.r-foundation .mm-b{border-left-color:var(--found)}
.k-course.r-employability .mm-b{border-left-color:var(--employ)}
.k-course.r-swapped .mm-b{border-left:6px dashed var(--ink-2)}
.k-cert .mm-b{border-left-color:var(--cert)}
.k-course.r-orientation .mm-b{border-left-color:var(--orient)}.k-course.r-readiness .mm-b{border-left:6px solid var(--employ);opacity:.82}
.k-cert.r-course .mm-b{border-left-color:var(--course3)}.k-cert.r-trending .mm-b{border-left-color:var(--trend)}.k-cert.r-elective .mm-b,.k-course.r-elective .mm-b{border-left:6px solid var(--elect)}
.k-onet .mm-b{background:var(--onet);border-color:var(--onet);color:#fff;border-radius:0}.k-occ .mm-b{background:#fff;color:var(--ink);border:0;border-left:6px solid var(--onet);max-width:320px}.k-odom .mm-b{background:#DCE7F6;color:var(--ink);border-color:#DCE7F6;font-weight:600;font-size:13px}
.k-module .mm-b{background:var(--mint);color:var(--ink);border-color:var(--mint);font-weight:500;font-size:13px;line-height:17px;max-width:300px}
.k-topic .mm-b{background:transparent;color:#E9F3F0;font-weight:500;font-size:12.5px;line-height:16px;padding:6px 10px;max-width:300px}
/* details panel */
.panel{border-left:1px solid var(--line);background:#fff;display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:calc(640px + 59px + 39px)}
.panel .ph{padding:18px 22px 14px;border-bottom:1px solid var(--line-2);display:grid;gap:8px}
.panel .ph .kicker,.kicker{font:700 12px/1.2 var(--font);letter-spacing:.06em;text-transform:uppercase;color:var(--ink-2)}
.panel .ph h3{font-size:24px;line-height:29px;letter-spacing:-.02em}
.panel .pb{padding:18px 22px 24px;overflow:auto;display:grid;gap:18px;align-content:start}
.panel .pb p{font-size:15px;line-height:23px;color:var(--ink)}
.muted{color:var(--ink-2);font-size:13.5px;line-height:20px}
.metric{display:grid;gap:4px}
.metric .big{font:700 56px/1 var(--font);letter-spacing:-.03em}
.metric .big.pending{font-size:30px;line-height:1.1;color:var(--ink-2)}
.metric .lab{font:500 15px/20px var(--font);display:flex;align-items:center;gap:8px}
.metric .bar{height:8px;background:var(--line-2);margin-top:8px}
.metric .bar i{display:block;height:100%;background:var(--teal)}
.rel{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 14px;align-items:center}
.rel .v{font:700 34px/1 var(--font);letter-spacing:-.02em}
.rel .lab{font:500 14px/18px var(--font);display:flex;align-items:center;gap:8px}
.scorebar{display:block;height:6px;background:var(--line-2);width:100%}
.scorebar i{display:block;height:100%;background:var(--ink)}
.mi{all:unset;cursor:pointer;width:18px;height:18px;border-radius:50%;border:1.5px solid var(--ink-2);display:inline-grid;place-items:center;font:700 11px/1 Georgia,serif;font-style:italic;color:var(--ink-2);flex:none}
.mi:hover,.mi:focus-visible,.mi[aria-expanded="true"]{border-color:var(--orange);color:var(--orange);outline:none}
.explain{background:var(--mint-2);border-left:4px solid var(--teal);padding:12px 14px;font-size:14px;line-height:21px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{font:700 11px/1 var(--font);letter-spacing:.04em;text-transform:uppercase;padding:6px 8px;border-radius:2px;background:var(--line-2)}
.c-orientation{background:var(--orient);color:#fff}.c-readiness{background:#fff;color:var(--ink);outline:1.5px solid var(--employ)}.c-course{background:var(--course3);color:#fff}.c-trending{background:var(--trend);color:#fff}.c-elective{background:#fff;color:var(--ink);outline:1.5px solid var(--elect)}.c-onet{background:var(--onet);color:#fff}.c-hot{background:#FFE3D3;color:#8a2c00}.c-core{background:var(--ink);color:#fff}.c-supp{background:var(--line-2);color:var(--ink)}
.c-career{background:var(--teal);color:var(--ink)}.c-foundation{background:var(--maroon);color:#fff}.c-employability{background:var(--orange);color:var(--ink)}.c-certificate{background:var(--gold);color:var(--ink)}.c-swapped{background:#fff;color:var(--ink);outline:1.5px dashed var(--ink-2)}.c-tier{background:var(--ink);color:#fff}
.kv{display:grid;gap:12px}
.op{display:grid;gap:10px;margin:2px 0 18px;padding:16px 18px;border:1px solid var(--line);border-radius:4px}
.op:empty{display:none}
.op-h{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;justify-content:space-between}
.op-share{font-size:12px;color:var(--ink-2)}
.op-tabs{display:flex;flex-wrap:wrap;gap:6px}
.op-tabs button{all:unset;cursor:pointer;font:600 12.5px/1.25 var(--font);padding:6px 10px;border:1px solid var(--line);border-radius:999px;color:var(--ink)}
.op-tabs button[aria-selected=true]{background:var(--ink);border-color:var(--ink);color:#fff}
.op-tabs button:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
.op-t{margin:0;font:700 17px/1.25 var(--font)}
.op p{margin:0}
.op-tasks{margin:2px 0 0;padding-left:18px;display:grid;gap:4px;font-size:14px;line-height:20px}
.op-src{font-size:12px;line-height:17px;color:var(--ink-2)}
.op-src a{color:var(--ink);text-decoration-color:var(--orange);text-underline-offset:3px}
.kv div{display:grid;gap:2px}
.kv b{font:700 13px/18px var(--font)}
.kv span{font-size:14px;line-height:21px;color:var(--ink)}
.quote{border-left:3px solid var(--gold);padding:4px 0 4px 12px;font-size:13.5px;line-height:20px;color:var(--ink)}
.quote cite{display:block;font-style:normal;color:var(--ink-2);font-size:12px;margin-top:4px}
.rows{display:grid}
.row2{display:grid;grid-template-columns:16px minmax(0,1fr) 46px;gap:10px;padding:9px 0;border-top:1px solid var(--line-2);font-size:14px;line-height:19px;align-items:start}
.row2:first-child{border-top:0}
.row2 small{display:block;color:var(--ink-2);font-size:12.5px;line-height:17px;margin-top:2px}
.row2 .v{text-align:right;color:var(--ink)}
.row2 .slot{margin-top:3px}
.note{padding:12px 14px;font-size:14px;line-height:21px}
.note.gap{background:var(--bg-2);border:1px solid var(--line-2)}
.note.weak{background:#FFF1E8;border:1px solid #FFC9AD}
.note.pend{background:var(--gold-soft);border:1px solid #F5D77A}
.toast{display:flex;gap:12px;align-items:center;justify-content:space-between;background:var(--green);color:#fff;padding:10px 14px;font-size:13.5px;line-height:19px}
.toast button{all:unset;cursor:pointer;font-weight:700;color:var(--gold);text-decoration:underline;text-underline-offset:3px}
.btnrow{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.status{font-size:13px;color:var(--ink-2)}
.crumbs{display:flex;flex-wrap:wrap;gap:4px 8px;font-size:12.5px;color:var(--ink-2)}
.crumbs button{all:unset;cursor:pointer;text-decoration:underline;text-decoration-color:var(--gold);text-underline-offset:3px}
.linkish{all:unset;cursor:pointer;color:var(--ink);text-decoration:underline;text-decoration-color:var(--orange);text-underline-offset:3px;font-weight:600}
/* live counts */
.livebar{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-top:18px;font-size:13.5px;line-height:20px;color:var(--ink-2)}
.livebar .dot{width:9px;height:9px;border-radius:50%;background:var(--elect);display:inline-block}
.livebar.on .dot{background:#1DA65A;box-shadow:0 0 0 3px rgba(29,166,90,.18)}
/* substitution dialog */
dialog.sd{border:1px solid var(--line);padding:0;max-width:820px;width:calc(100% - 32px);max-height:calc(100dvh - 48px);color:var(--ink);background:#fff;box-shadow:0 24px 64px rgba(0,0,0,.28)}
dialog.sd::backdrop{background:rgba(15,42,35,.62)}
.sd form{display:grid;grid-template-rows:auto auto minmax(0,1fr) auto;max-height:calc(100dvh - 50px)}
.sd-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;padding:26px 30px 18px;border-bottom:1px solid var(--line-2)}
.sd-head h3{font-size:26px;line-height:31px;letter-spacing:-.02em;margin-top:6px}
.sd-x{all:unset;cursor:pointer;width:36px;height:36px;border-radius:50%;border:1px solid var(--line);display:grid;place-items:center;font-size:20px;flex:none}
.sd-x:hover{background:var(--bg-2)} .sd-x:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
.sd-intro{padding:18px 30px 6px;display:grid;gap:14px}
.sd-current{display:grid;grid-template-columns:minmax(0,1fr) 150px 140px;gap:16px;align-items:center;background:var(--bg-2);border:1px solid var(--line-2);padding:12px 14px}
.sd-current .tag{font:700 11px/1 var(--font);letter-spacing:.06em;text-transform:uppercase;color:var(--ink-2);display:block;margin-bottom:4px}
.sd-help{font-size:14px;line-height:21px;color:var(--ink-2)}
.sd-cols,.sd-row{display:grid;grid-template-columns:22px minmax(0,1fr) 150px 140px;gap:16px;align-items:center}
.sd-cols{padding:10px 30px 8px;font:700 12px/1.2 var(--font);letter-spacing:.04em;text-transform:uppercase;color:var(--ink-2);border-bottom:1px solid var(--line)}
.sd-cols span:first-child{grid-column:2}
.sd-list{overflow:auto;padding:0 30px}
.sd-row{padding:12px 10px;margin:0 -10px;border-bottom:1px solid var(--line-2);cursor:pointer;border-left:4px solid transparent}
.sd-row:hover{background:var(--bg-2)}
.sd-row.on{background:var(--gold-soft);border-left-color:var(--gold)}
.sd-row input{appearance:none;-webkit-appearance:none;margin:0;width:20px;height:20px;border-radius:50%;border:1.5px solid var(--ink-2);display:grid;place-items:center;cursor:pointer}
.sd-row input:checked{border-color:var(--ink)}
.sd-row input:checked::after{content:"";width:10px;height:10px;border-radius:50%;background:var(--ink)}
.sd-row input:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
.sd-name{font:700 15px/20px var(--font)}
.sd-name small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font:400 13px/18px var(--font);color:var(--ink-2);margin-top:2px}
.sd-score{display:grid;grid-template-columns:minmax(0,1fr) 38px;gap:8px;align-items:center;font:700 14px var(--font)}
.sd-cov{font:700 14px/18px var(--font)}
.sd-cov small{display:block;font:500 12px/16px var(--font)}
.up{color:var(--teal-ink)} .down{color:#b4441a} .same{color:var(--ink-2)}
.sd-foot{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:flex-end;padding:16px 30px 22px;border-top:1px solid var(--line)}
.sd-foot .sum{margin-right:auto;font-size:14px;line-height:20px;max-width:430px}
dialog.sd.nocov .sd-cols,dialog.sd.nocov .sd-row{grid-template-columns:22px minmax(0,1fr) 180px}
dialog.sd.nocov .sd-current{grid-template-columns:minmax(0,1fr) 180px}
dialog.sd.nocov .sd-cov,dialog.sd.nocov .sd-cols span:last-child{display:none}
/* matrix */
.mx{overflow-x:auto;margin-top:40px;border:1px solid var(--line);background:#fff}
table{border-collapse:separate;border-spacing:0;font-size:13px;min-width:980px;width:100%}
th,td{padding:6px 6px;border-bottom:1px solid var(--line-2);text-align:center}
thead th{position:sticky;top:0;background:#fff;font:700 12px/1.2 var(--font);vertical-align:bottom;height:118px;border-bottom:1px solid var(--line)}
thead th button{all:unset;cursor:pointer;writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;padding:2px}
thead th button[aria-pressed="true"]{color:var(--orange)}
th.cn,td.cn{text-align:left;position:sticky;left:0;background:#fff;white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis;z-index:1;font-weight:500}
tr.tierrow td{background:var(--gold);font:700 13px/1 var(--font);text-align:left;padding:9px 10px}
td.cell i{display:inline-block;width:14px;height:14px}
td.cnt{color:var(--ink-2)}
.colsel{background:var(--gold-soft)}
#tip{position:fixed;z-index:40;pointer-events:none;background:var(--ink);color:#fff;font-size:13px;line-height:19px;padding:8px 10px;max-width:320px;display:none;border-radius:4px}
/* FAQ, AYCE accordion */
.faq{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:68px;margin-top:56px;align-items:start}
.faq-list{display:grid}
.faq-q{all:unset;box-sizing:border-box;cursor:pointer;display:flex;justify-content:space-between;gap:18px;align-items:center;padding:20px 0;border-bottom:1px solid var(--line);font:400 16px/22px var(--font)}
.faq-q[aria-expanded="true"]{font-weight:700}
.faq-q svg{width:18px;height:18px;stroke:var(--ink);fill:none;stroke-width:1.6;flex:none}
.faq-a{border:1px solid var(--line);padding:44px 48px;display:grid;gap:18px;position:sticky;top:150px}
.faq-a h3{font-size:24px;line-height:30px;letter-spacing:-.02em}
.faq-a p,.faq-a li{font-size:16px;line-height:26px}
.faq-a ul,.faq-inline ul{margin:0;padding-left:20px;display:grid;gap:6px}
.faq-inline{display:none}
/* footer */
footer .f1{background:#191919;color:#fff;padding-block:40px}
footer .f1 p{max-width:760px;font-size:14px;line-height:22px;color:#e8e8e8}
footer .f1 b{color:var(--orange)}
footer .f2{background:var(--gold);padding-block:28px}
footer .f2 .container{display:flex;flex-wrap:wrap;gap:12px 32px}
footer .f2 a{font:700 15px var(--font);text-decoration:none}
footer .f3{background:#E8E8E8;padding-block:18px;font-size:14px}
footer .f3 .container{display:flex;flex-wrap:wrap;gap:8px 32px}
@media (max-width:1100px){.workspace{grid-template-columns:minmax(0,1fr)}.panel{border-left:0;border-top:1px solid var(--line);height:auto;max-height:none}}
@media (max-width:900px){.hero .container{grid-template-columns:minmax(0,1fr)}.net{justify-self:start}.tlabels,.tcards{grid-template-columns:minmax(0,1fr)}.tlabels::before{display:none}.starthere{display:none}.roles{grid-template-columns:repeat(2,minmax(0,1fr))}.faq{grid-template-columns:minmax(0,1fr);gap:0}.faq-a{display:none}.faq-inline{display:grid;gap:12px;padding:0 0 20px;border-bottom:1px solid var(--line)}.faq-inline[hidden]{display:none}.brand .sub,.brand .div{display:none}.top .acts .line{display:none}}
@media (max-width:640px){.sd-cols{display:none}.sd-row{grid-template-columns:22px minmax(0,1fr);row-gap:6px}.sd-row .sd-score,.sd-row .sd-cov{grid-column:2}.sd-current{grid-template-columns:minmax(0,1fr)}.sd-head,.sd-intro,.sd-foot{padding-left:18px;padding-right:18px}.sd-list{padding:0 18px}}
@media (max-width:430px){.top .acts .explore{display:none}}
@media (max-width:560px){.roles{grid-template-columns:minmax(0,1fr)}section.band{padding-block:56px}.mm{height:520px}.toolbar .hint{display:none}.fact b{font-size:28px}}
</style>

<header class="top"><div class="container">
  <a class="brand" href="#top" aria-label="TEC Learning Paths, top of page"><span class="mark">AYCE <span>Digital</span></span><span class="div"></span><span class="sub">TEC Learning Paths</span></a>
  <div class="acts"><a class="pill line" href="#method">Methodology</a><a class="pill gold" id="faculty-entry" href="/learning-paths/faculty" title="Faculty: review and approve the learning paths (sign-in required)">Faculty mode</a><a class="pill gold explore" href="#paths">Explore the paths</a></div>
</div></header>

<main id="top">
<section class="hero"><div class="container">
  <div>
    <h1>Workforce-Driven Learning Paths <span class="hl">for the TEC Curriculum</span></h1>
    <p id="herop"></p>
    <div class="cta"><a class="pill ghost" href="#paths">Explore the learning paths <span aria-hidden="true">↓</span></a></div>
  </div>
  __NETWORK__
</div></section>

<nav class="onpage" aria-label="On this page"><div class="container">
  <b>On this page:</b>
  <div class="navlinks"><a href="#journey">How paths are built</a><a href="#paths">Learning paths</a><a href="#alloc">Course allocation</a><a href="#method">Methodology</a></div>
  <a class="pill gold" href="#paths">Explore the paths</a>
</div></nav>

<section class="band" id="journey"><div class="container">
  <div class="head">
    <div class="eyebrow">__SQUIGGLE__<span>How every path is built</span></div>
    <h2>An orientation, six foundational courses, up to twelve applied courses and a certification</h2>
    <p class="lead">Every learning path follows the TEC tier structure. Each tier is filled from the TEC course folders with the courses that best match the path's job postings and its O*NET occupations, and each course is placed in a role. Every course in the folders appears in at least one path.</p>
  </div>
  <div class="journey">
    <div class="tlabels">
      <span class="tlabel"><span class="starthere">Start here</span>Tier 1:<br>Foundational Skills</span>
      <span class="tlabel">Tier 2:<br>Applied &amp; Professional Skills</span>
      <span class="tlabel">Tier 3:<br>Career-Specific Certifications</span>
    </div>
    <div class="tcards">
      <div class="tcard"><h3>Build digital and workplace foundations</h3>
        <p>Every path starts with <b>Your Guide to AYCE Digital</b>, then six short, self-paced courses: three specific to the career and three foundation courses shared across careers.</p>
        <div class="tpanel t1">
          <div class="row">__I_CLOCK__<div><b>Orientation + 6 courses</b>1–2 hours each, self-paced</div></div>
          <div class="row">__I_CURSOR__<div><b>3 career-specific · 3 foundation</b><span class="slots"><i class="slot s-career"></i><i class="slot s-career"></i><i class="slot s-career"></i><i class="slot s-foundation"></i><i class="slot s-foundation"></i><i class="slot s-foundation"></i></span></div></div>
          <div class="row">__I_BRIEF__<div><b>Unlocks Tier 2</b>Intermediate, career-focused courses</div></div>
        </div></div>
      <div class="tcard"><h3>Develop practical, job-ready skills</h3>
        <p>Up to twelve applied courses: five career-specific, four foundation and three employability courses for the job search, with one Excel course at intermediate level. The four other career-readiness courses are listed as optional.</p>
        <div class="tpanel t2">
          <div class="row">__I_CLOCK__<div><b>Up to 12 courses</b>4–10 hours each, self-paced</div></div>
          <div class="row">__I_CURSOR__<div><b>5 career-specific · 4 foundation · 3 employability</b><span class="slots"><i class="slot s-career"></i><i class="slot s-career"></i><i class="slot s-career"></i><i class="slot s-career"></i><i class="slot s-career"></i><i class="slot s-foundation"></i><i class="slot s-foundation"></i><i class="slot s-foundation"></i><i class="slot s-foundation"></i><i class="slot s-employability"></i><i class="slot s-employability"></i><i class="slot s-employability"></i></span></div></div>
          <div class="row">__I_BRIEF__<div><b>Unlocks Tier 3</b>Certification and career tracks</div></div>
        </div></div>
      <div class="tcard"><h3>Specialize in a high-demand career</h3>
        <p>The certification best matched to the path's job postings, an alternative where a second is also relevant, a standalone Tier 3 course where one clearly fits, and the AI in Business Certificate as the trending pick.</p>
        <div class="tpanel t3">
          <div class="row">__I_CLOCK__<div><b>Certification program</b>2–15 weeks, depending on the program</div></div>
          <div class="row">__I_SCREEN__<div><b>Certification · Tier 3 course</b><span class="slots"><i class="slot s-certificate"></i><i class="slot s-course"></i></span></div></div>
          <div class="row">__I_CERT__<div><b>Trending: AI in Business</b>AI is requested in the postings of every path</div></div>
        </div></div>
    </div>
    <div class="roles">
      <div class="role"><i class="s-orientation"></i><div><b>Start here</b><span>The AYCE Digital orientation, taken first in every path.</span></div></div>
      <div class="role"><i class="s-career"></i><div><b>Career-specific</b><span>Courses most distinctive to the career: their relevance to this path is well above their average across all paths.</span></div></div>
      <div class="role"><i class="s-foundation"></i><div><b>Foundation</b><span>High-relevance courses shared across career paths.</span></div></div>
      <div class="role"><i class="s-employability"></i><div><b>Employability</b><span>Job-search and career-readiness courses, included in every path by program design.</span></div></div>
      <div class="role"><i class="s-readiness"></i><div><b>Optional career readiness</b><span>Further job-search courses offered in every path.</span></div></div>
      <div class="role"><i class="s-certificate"></i><div><b>Certification</b><span>The Tier 3 program with the highest relevance to the path, and an alternative where relevant.</span></div></div>
      <div class="role"><i class="s-course"></i><div><b>Tier 3 course</b><span>A standalone university course, included only where it is clearly distinctive to the path.</span></div></div>
      <div class="role"><i class="s-trending"></i><div><b>Trending</b><span>The AI in Business Certificate: AI is requested in the job postings of every path.</span></div></div>
      <div class="role"><i class="s-elective"></i><div><b>Elective</b><span>A course placed where it fits best, so that every course in the TEC folders is in at least one path.</span></div></div>
    </div>
  </div>
</div></section>

<section class="band alt" id="paths"><div class="container">
  <div class="head">
    <div class="eyebrow">__SQUIGGLE__<span>Learning paths</span></div>
    <h2>Explore the learning paths as a <span class="hl-gold">mind map</span></h2>
    <p class="lead">Start from a career area and open a path. Each branch opens the next level: the tiers, the selected courses and each course's modules. Every course shows its relevance to the path on a scale of 0 to 1, which draws on the path's job postings and on O*NET: the occupations' core tasks, skills, technologies and Job Zones. Select any branch to see the reasoning behind it, and substitute courses to compare alternatives.</p>
  </div>
  <div class="facts" id="facts"></div>
  <div class="livebar" id="livebar" aria-live="polite"></div>
  <div class="workspace">
    <div class="mapwrap">
      <div class="toolbar" role="toolbar" aria-label="Mind map controls">
        <label class="sr" for="goto">Go to a learning path</label>
        <select id="goto"></select>
        <button class="pill small" id="openTiers" type="button">Open all tiers</button>
        <button class="pill small" id="collapse" type="button">Collapse all</button>
        <div class="zoom"><button type="button" id="zout" aria-label="Zoom out">−</button><button type="button" id="zin" aria-label="Zoom in">+</button><button type="button" id="zfit" aria-label="Fit the map to the view">⤢</button></div>
        <span class="hint">Drag to move · Ctrl + scroll to zoom</span>
      </div>
      <div class="mm" id="map" aria-label="Learning paths mind map"></div>
      <div class="legend" aria-label="Course roles"><span><i class="slot s-career"></i>Career-specific</span><span><i class="slot s-foundation"></i>Foundation</span><span><i class="slot s-employability"></i>Employability</span><span><i class="slot s-orientation"></i>Start here</span><span><i class="slot s-readiness"></i>Optional</span><span><i class="slot s-certificate"></i>Certification</span><span><i class="slot s-course"></i>Tier 3 course</span><span><i class="slot s-trending"></i>Trending</span><span><i class="slot s-elective"></i>Elective</span><span><i class="slot s-swapped"></i>Substituted</span><span>0.00–1.00 = relevance to the path</span></div>
    </div>
    <aside class="panel" aria-live="polite"><div class="ph" id="ph"></div><div class="pb" id="pb"></div></aside>
  </div>
</div></section>

<section class="band" id="alloc"><div class="container">
  <div class="head">
    <div class="eyebrow">__SQUIGGLE__<span>Course allocation</span></div>
    <h2>Which courses each path uses</h2>
    <p class="lead">Each row is a TEC course and each column a learning path. A filled cell means the course is part of that path, and its color gives the course's role. Courses used by most paths form the common core. Every course in the TEC folders is used by at least one path; where a course would otherwise appear in none, it is placed as an elective in the path it suits best. Select a column heading to open that path in the mind map.</p>
  </div>
  <div class="mx"><table id="mx"></table></div>
</div></section>

<section class="band alt" id="method"><div class="container">
  <div class="eyebrow">__SQUIGGLE__</div>
  <div class="head" style="margin-top:12px"><h2>Methodology</h2></div>
  <div class="faq" id="faq"></div>
</div></section>
</main>

<footer>
  <div class="f1"><div class="container"><p id="foot"></p></div></div>
  <div class="f2"><div class="container"><a href="#journey">How paths are built</a><a href="#paths">Learning paths</a><a href="#alloc">Course allocation</a><a href="#method">Methodology</a></div></div>
  <div class="f3"><div class="container"><span>TEC Learning Paths</span><span>Africa Skills Observatory</span><span>Job postings and TEC course plans, November 2026</span></div></div>
</footer>
<div id="tip" role="tooltip"></div>

<dialog class="sd" id="sd" aria-labelledby="sd-title">
  <form method="dialog">
    <div class="sd-head"><div><span class="kicker" id="sd-kicker"></span><h3 id="sd-title"></h3></div><button class="sd-x" value="cancel" aria-label="Close">×</button></div>
    <div class="sd-intro"><div class="sd-current" id="sd-current"></div><p class="sd-help" id="sd-help"></p></div>
    <div style="display:grid;grid-template-rows:auto minmax(0,1fr);min-height:0">
      <div class="sd-cols" aria-hidden="true"><span>Course</span><span>Relevance (0–1)</span><span>Skill coverage after</span></div>
      <div class="sd-list" id="sd-list" role="radiogroup" aria-label="Replacement courses"></div>
    </div>
    <div class="sd-foot"><span class="sum" id="sd-sum">Select a course to compare.</span><button class="pill line" value="cancel" type="submit">Cancel</button><button class="pill gold" id="sd-ok" value="ok" type="submit" disabled>Substitute course</button></div>
  </form>
</dialog>

<script>
const D = __DATA__;
const fmt = n => Number(n).toLocaleString("en-US");
const pct = v => Math.round(Math.round(v * 10000) / 100) + "%";   // round the exact figure: 0.375 is stored as 0.37499…
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ROLE = {orientation: "Start here", career: "Career-specific", foundation: "Foundation", employability: "Employability", readiness: "Optional career readiness",
  certificate: "Certification", course: "Tier 3 course", trending: "Trending", elective: "Elective", swapped: "Substituted"};
const TIER = {"0": "Start here", "1": "Foundational Skills", "2": "Applied & Professional Skills", "3": "Career-Specific Certification"};
const TIERS = ["0", "1", "2", "3"];
const CAT = Object.fromEntries(D.catalog.map(c => [c.name, c]));
const byKey = Object.fromEntries(D.paths.map(p => [p.key, p]));
const areaName = Object.fromEntries(D.areas.map(a => [a.key, a.name]));
const SQUIG = `__SQUIGGLE__`;
const docName = f => (f || "").split("/").pop().replace(/\.txt$/, "");

/* ---------- live job counts (from the dashboard, when the page is served by it) ---------- */
let LIVE = null;
const postingsOf = p => (LIVE && LIVE.paths && LIVE.paths[p.key] != null) ? LIVE.paths[p.key] : p.postings;
/* An area counts each posting once, though a posting can fit two of its paths: never the sum of the paths. */
const areaPostingsOf = a => (LIVE && LIVE.areas && LIVE.areas[a.key] != null) ? LIVE.areas[a.key] : a.postings;
const when = iso => { try { return new Date(iso).toLocaleDateString("en-GB", {day: "numeric", month: "long", year: "numeric"}); } catch (e) { return iso; } };

/* ---------- versions: students see the version faculty approved; faculty mode (faculty.js) edits a draft ---------- */
const MODE = window.LP_MODE === "faculty" ? "faculty" : "student";
const BASE = {paths: D.paths.map(p => ({...p})), catalog: D.catalog.slice()};
let VERSION = null;    // the version shown: {id, number, approvedAt}
let PREVIEW = null;    // faculty mode only: a proposed change shown on the map before it is approved
function reindex() {
  for (const k of Object.keys(CAT)) delete CAT[k];
  for (const c of D.catalog) CAT[c.name] = c;
  for (const k of Object.keys(byKey)) delete byKey[k];
  for (const p of D.paths) byKey[p.key] = p;
}
/* A version holds what faculty can change: each path's name, texts, status and picks, and the paths and courses faculty
   added, with their relevance scores. Everything else (the relevance of catalogue courses, the skill-coverage inputs,
   the occupations) is this generated baseline. Retired paths are hidden from students. */
function applyContent(content) {
  if (!content || !Array.isArray(content.paths)) return;
  const added = content.courses || {}, addedScores = content.courseScores || {};
  // an upload under a catalogue course's name is that course's newer structure: it takes the course's place
  const baseNames = new Set(BASE.catalog.map(c => c.name));
  D.catalog = BASE.catalog.map(c => added[c.name] ? {...added[c.name], uploaded: true} : c)
    .concat(Object.values(added).filter(c => !baseNames.has(c.name)).map(c => ({...c, uploaded: true})));
  const base = Object.fromEntries(BASE.paths.map(p => [p.key, p]));
  D.paths = content.paths.filter(c => MODE === "faculty" || c.status !== "retired").map(c => {
    const b = base[c.key];
    const p = b ? {...b, name: c.name, short: c.short, why: c.why, gap: c.gap, picks: c.picks,
        // faculty gave the path new jobs: what scoring them gave replaces the generated figures
        ...(c.rule ? {rule: c.rule, postings: c.postings, occupations: c.occupations, weak: c.weak, scores: c.scores, cov: c.cov,
          jz: c.jz, trend: c.trend, taskOccupations: c.taskOccupations || []} : {})}
      : {postings: 0, occupations: [], cov: [], jz: {mean: null}, trend: {ai_postings: 0, ai_hot_tools: 0}, weak: false, ...c, added: true};
    p.status = c.status || "active";
    p.scores = {...(p.scores || {})};
    for (const [name, byPath] of Object.entries(addedScores)) if (byPath && byPath[p.key]) p.scores[name] = byPath[p.key];
    return p;
  });
  reindex();
}

/* ---------- selection state (per viewer, stored in this browser only; students only) ---------- */
let custom = {};
/* Keyed by the approved version: a substitution made against an earlier version is not carried onto a newer one. */
const storeKey = () => "tec-paths-custom-v4" + (VERSION && VERSION.number > 1 ? ":" + VERSION.id : "");
function loadCustom() {
  if (MODE !== "student") { custom = {}; return; }
  try { custom = JSON.parse(localStorage.getItem(storeKey()) || "{}") || {}; } catch (e) { custom = {}; }
  for (const k of Object.keys(custom)) if (!byKey[k]) delete custom[k];
}
function save() { if (MODE !== "student") return; try { localStorage.setItem(storeKey(), JSON.stringify(custom)); } catch (e) {} }
function picksOf(p) {
  const c = MODE === "student" ? custom[p.key] : null, out = {};
  for (const t of TIERS) out[t] = (c && c[t]) ? c[t] : (p.picks[t] || []);
  return out;
}
const score = (p, n) => (p.scores[n] || [0, ""])[0];
const basis = (p, n) => (p.scores[n] || [0, ""])[1];
const hotShare = (p, n) => (p.scores[n] || [0, "", null])[2];
const taskFit = (p, n) => (p.scores[n] || [])[3];
const taskBy = (p, n) => (p.scores[n] || [])[4] || [];
/* Skill coverage, from the course plans only: the share of the path's 20 most requested posting skills
   (weighted by the share of postings requesting each) that the core path teaches: the orientation, the Tier 1
   and Tier 2 slots, the main certification and the Tier 3 course. Optional, trending and elective courses
   and the alternative certification are extras and do not count. */
const CORE = new Set(["orientation", "career", "foundation", "employability", "swapped"]);
function corePicks(picks) {
  const out = [];
  for (const t of ["0", "1", "2"]) for (const [n, r] of picks[t]) if (CORE.has(r)) out.push(n);
  const main = picks["3"].find(x => x[1] === "certificate"); if (main) out.push(main[0]);
  for (const [n, r] of picks["3"]) if (r === "course") out.push(n);
  return out;
}
function coverage(p, picks) {
  const chosen = corePicks(picks);
  const pending = chosen.some(n => CAT[n].status === "pending");
  const taught = new Set();
  for (const n of chosen) for (const s of Object.keys(CAT[n].skills || {})) taught.add(s);
  let num = 0, den = 0;
  for (const [s, v] of p.cov) { den += v; if (taught.has(s)) num += v; }
  return {value: den ? num / den : 0, pending};
}
const covText = c => c.pending ? "pending" : pct(c.value);

/* ---------- mind map engine ---------- */
const CHEV = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4"/></svg>';
class MindMap {
  constructor(host, opt = {}) {
    this.host = host; this.opt = opt; this.interactive = opt.interactive !== false;
    host.innerHTML = '<div class="mm-stage"><svg class="mm-edges"></svg><div class="mm-nodes" role="tree"></div></div>';
    this.stage = host.firstChild; this.svg = this.stage.firstChild; this.layer = this.stage.lastChild;
    this.k = 1; this.tx = 24; this.ty = 24; this.els = new Map(); this.pos = new Map(); this.sel = null; this.anim = 0;
    if (this.interactive) this.bind();
  }
  setRoot(root) { this.root = root; this.index(); this.update(false); }
  index() {
    this.byId = new Map();
    const walk = (n, parent, depth) => { n.parent = parent; n.depth = depth; n.ln = n.line || (parent && parent.ln) || null; this.byId.set(n.id, n); (n.children || []).forEach(c => walk(c, n, depth + 1)); };
    walk(this.root, null, 0);
  }
  visible() { const out = []; const walk = n => { out.push(n); if (n.open && n.children) n.children.forEach(walk); }; walk(this.root); return out; }
  el(n) {
    let e = this.els.get(n.id);
    if (!e) {
      e = document.createElement("div");
      e.innerHTML = '<button class="mm-b" type="button"><span class="l"></span><span class="s"></span></button>';
      const b = e.firstChild;
      b.addEventListener("click", ev => { ev.stopPropagation(); this.activate(this.byId.get(e.dataset.id), true); });
      b.addEventListener("keydown", ev => this.key(ev, this.byId.get(e.dataset.id)));
      this.layer.appendChild(e); this.els.set(n.id, e);
    }
    e.dataset.id = n.id;
    e.className = "mm-n k-" + n.kind + (n.cls ? " " + n.cls : "") + (n.open ? " open" : "") + (this.sel === n.id ? " sel" : "");
    const b = e.firstChild;
    b.querySelector(".l").textContent = n.label;
    if (n.fill) { b.style.background = n.fill; b.style.borderColor = n.fill; b.style.color = n.fg; }
    const s = b.querySelector(".s"); s.textContent = n.sub || ""; s.hidden = !n.sub;
    b.setAttribute("role", "treeitem"); b.setAttribute("aria-level", n.depth + 1);
    const kids = n.children && n.children.length;
    if (kids) b.setAttribute("aria-expanded", !!n.open); else b.removeAttribute("aria-expanded");
    b.setAttribute("aria-selected", this.sel === n.id);
    let t = e.querySelector(".mm-t");
    if (kids) {
      if (!t) {
        t = document.createElement("button"); t.className = "mm-t"; t.type = "button"; t.innerHTML = CHEV; t.tabIndex = -1;
        t.addEventListener("click", ev => { ev.stopPropagation(); this.toggle(this.byId.get(e.dataset.id)); });
        e.appendChild(t);
      }
      t.setAttribute("aria-label", (n.open ? "Collapse " : "Expand ") + n.label);
      if (!this.interactive) t.style.visibility = n.open ? "hidden" : "visible";
    } else if (t) t.remove();
    return e;
  }
  layout(vis) {
    const H = this.opt.hgap || 72, V = this.opt.vgap || 12, size = new Map(), colW = [];
    for (const n of vis) {
      const b = this.els.get(n.id).firstChild, kids = n.children && n.children.length;
      const s = {w: b.offsetWidth, h: b.offsetHeight, tw: kids ? 32 : 0};
      size.set(n.id, s); colW[n.depth] = Math.max(colW[n.depth] || 0, s.w + s.tw);
    }
    const colX = [0];
    for (let d = 1; d < colW.length; d++) colX[d] = colX[d - 1] + colW[d - 1] + H;
    const pos = new Map();
    const place = (n, top) => {
      const s = size.get(n.id);
      if (!n.open || !n.children || !n.children.length) { pos.set(n.id, {x: colX[n.depth], y: top, ...s}); return top + s.h + V; }
      let cur = top;
      for (const c of n.children) cur = place(c, cur);
      const f = pos.get(n.children[0].id), l = pos.get(n.children[n.children.length - 1].id);
      const cy = (f.y + f.h / 2 + l.y + l.h / 2) / 2;
      pos.set(n.id, {x: colX[n.depth], y: cy - s.h / 2, ...s});
      return Math.max(cur, cy + s.h / 2 + V);
    };
    place(this.root, 0);
    let minY = Infinity; for (const p of pos.values()) minY = Math.min(minY, p.y);
    if (minY < 0) for (const p of pos.values()) p.y -= minY;
    return pos;
  }
  update(animate = true) {
    const vis = this.visible(), ids = new Set(vis.map(n => n.id));
    for (const n of vis) this.el(n);
    for (const [id, e] of [...this.els]) if (!ids.has(id) && e.dataset.leaving !== "1") e.dataset.leaving = "1";
    const leaving = [...this.els].filter(([id]) => !ids.has(id));
    for (const n of vis) delete this.els.get(n.id).dataset.leaving;
    const next = this.layout(vis), prev = this.pos;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = new Map();
    for (const n of vis) {
      let p = prev.get(n.id);
      if (!p) { let a = n.parent; while (a && !prev.get(a.id)) a = a.parent; const q = a ? prev.get(a.id) : next.get(n.id); p = {...next.get(n.id), x: q.x, y: q.y, fresh: true}; }
      from.set(n.id, p);
    }
    const leaveTo = new Map();
    for (const [lid] of leaving) { let q = this.byId.get(lid); q = q && q.parent; while (q && !next.get(q.id)) q = q.parent; leaveTo.set(lid, q ? next.get(q.id) : null); }
    this.pos = next; this.vis = vis;
    const dur = (animate && !reduce && this.interactive) ? 300 : 0, t0 = performance.now(), id = ++this.anim;
    const ease = x => 1 - Math.pow(1 - x, 3);
    const finish = () => { for (const [lid, el] of leaving) { if (el.dataset.leaving === "1") { el.remove(); this.els.delete(lid); } } this.bounds = this.box(vis, next); };
    const frame = now => {
      if (id !== this.anim) { finish(); return; }
      const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = ease(k), cur = new Map();
      for (const n of vis) {
        const a = from.get(n.id), b = next.get(n.id), x = a.x + (b.x - a.x) * e, y = a.y + (b.y - a.y) * e;
        cur.set(n.id, {x, y, w: b.w, h: b.h, tw: b.tw});
        const el = this.els.get(n.id); el.style.transform = `translate(${x}px,${y}px)`; el.style.opacity = a.fresh ? e : 1;
      }
      for (const [lid, el] of leaving) {
        const a = prev.get(lid), b = leaveTo.get(lid) || a;
        if (a) { el.style.transform = `translate(${a.x + (b.x - a.x) * e}px,${a.y + (b.y - a.y) * e}px)`; }
        el.style.opacity = 1 - e;
      }
      this.edges(vis, cur);
      if (k < 1) requestAnimationFrame(frame); else finish();
    };
    if (dur) requestAnimationFrame(frame); else frame(performance.now());
  }
  edges(vis, cur) {
    const byColour = new Map();
    for (const n of vis) {
      if (!n.open || !n.children) continue;
      const p = cur.get(n.id); if (!p) continue;
      const sx = p.x + p.w + 32, sy = p.y + p.h / 2;
      for (const c of n.children) {
        const q = cur.get(c.id); if (!q) continue;
        const ex = q.x, ey = q.y + q.h / 2, m = (sx + ex) / 2, key = c.ln || "";
        byColour.set(key, (byColour.get(key) || "") + `M${sx.toFixed(1)} ${sy.toFixed(1)}C${m.toFixed(1)} ${sy.toFixed(1)} ${m.toFixed(1)} ${ey.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`);
      }
    }
    this.svg.innerHTML = [...byColour].map(([c, d]) => `<path d="${d}"${c ? ` style="stroke:${c};stroke-opacity:.9"` : ""}/>`).join("");
  }
  box(vis, pos) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of vis) { const p = pos.get(n.id); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w + p.tw); y1 = Math.max(y1, p.y + p.h); }
    return {x0, y0, x1, y1, w: x1 - x0, h: y1 - y0};
  }
  apply(smooth) {
    this.stage.style.transition = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "transform .35s ease" : "none";
    this.stage.style.transform = `translate(${this.tx}px,${this.ty}px) scale(${this.k})`;
  }
  fit(smooth = true, maxK = 1) {
    const b = this.box(this.vis, this.pos), W = this.host.clientWidth, Hh = this.host.clientHeight, pad = 40;
    this.k = Math.max(0.3, Math.min(maxK, (W - pad * 2) / b.w, (Hh - pad * 2) / b.h));
    this.tx = (W - b.w * this.k) / 2 - b.x0 * this.k; this.ty = (Hh - b.h * this.k) / 2 - b.y0 * this.k;
    this.apply(smooth);
  }
  zoom(f, cx, cy) {
    const W = this.host.clientWidth, Hh = this.host.clientHeight;
    cx = cx == null ? W / 2 : cx; cy = cy == null ? Hh / 2 : cy;
    const k = Math.max(0.25, Math.min(2.2, this.k * f));
    this.tx = cx - (cx - this.tx) * (k / this.k); this.ty = cy - (cy - this.ty) * (k / this.k); this.k = k; this.apply(true);
  }
  reveal(n) {
    // keep the node and its open branch in view: zoom out only if the branch cannot fit (never below 0.45),
    // then pan the least distance that brings it inside the view
    const vis = []; const walk = m => { vis.push(m); if (m.open && m.children) m.children.forEach(walk); }; walk(n);
    const b = this.box(vis, this.pos), W = this.host.clientWidth, Hh = this.host.clientHeight, pad = 32;
    const k = Math.max(0.45, Math.min(this.k, (W - 2 * pad) / b.w, (Hh - 2 * pad) / b.h));
    let tx = this.tx, ty = this.ty;
    if (k !== this.k) { const cx = W / 2, cy = Hh / 2; tx = cx - (cx - this.tx) * (k / this.k); ty = cy - (cy - this.ty) * (k / this.k); }
    const L = b.x0 * k + tx, R = b.x1 * k + tx, T = b.y0 * k + ty, B = b.y1 * k + ty;
    if (R - L <= W - 2 * pad) { if (R > W - pad) tx -= R - (W - pad); else if (L < pad) tx += pad - L; }
    else tx += pad - L;
    if (B - T <= Hh - 2 * pad) { if (B > Hh - pad) ty -= B - (Hh - pad); else if (T < pad) ty += pad - T; }
    else { const p = this.pos.get(n.id); ty = Hh / 2 - (p.y + p.h / 2) * k; }
    this.k = k; this.tx = tx; this.ty = ty; this.apply(true);
  }
  toggle(n, open) {
    if (!n.children || !n.children.length) return;
    n.open = open == null ? !n.open : open;
    if (n.open && this.opt.onOpen) this.opt.onOpen(n);
    this.update(true);
    if (this.interactive) setTimeout(() => this.reveal(n.open ? n : (n.parent || n)), 320);
  }
  select(n) {
    const old = this.sel; this.sel = n ? n.id : null;
    if (old && this.els.get(old) && this.byId.get(old)) this.el(this.byId.get(old));
    if (n && this.els.get(n.id)) this.el(n);
    if (this.opt.onSelect) this.opt.onSelect(n);
  }
  activate(n, toggle) { if (!n) return; this.select(n); if (toggle && n.children && n.children.length) this.toggle(n); }
  focus(n) { const e = this.els.get(n.id); if (e) e.firstChild.focus({preventScroll: true}); }
  key(ev, n) {
    const vis = this.vis || [], i = vis.indexOf(n);
    const go = m => { if (m) { ev.preventDefault(); this.select(m); this.focus(m); } };
    if (ev.key === "ArrowRight") { ev.preventDefault(); if (n.children && n.children.length && !n.open) this.toggle(n, true); else if (n.open) go(n.children[0]); }
    else if (ev.key === "ArrowLeft") { ev.preventDefault(); if (n.open) this.toggle(n, false); else go(n.parent); }
    else if (ev.key === "ArrowDown") go(vis[i + 1]);
    else if (ev.key === "ArrowUp") go(vis[i - 1]);
  }
  bind() {
    const h = this.host; let drag = null;
    h.addEventListener("pointerdown", e => { if (e.target.closest(".mm-n")) return; drag = {x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty}; h.setPointerCapture(e.pointerId); h.classList.add("dragging"); });
    h.addEventListener("pointermove", e => { if (!drag) return; this.tx = drag.tx + e.clientX - drag.x; this.ty = drag.ty + e.clientY - drag.y; this.apply(false); });
    const end = () => { drag = null; h.classList.remove("dragging"); };
    h.addEventListener("pointerup", end); h.addEventListener("pointercancel", end);
    h.addEventListener("wheel", e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault(); const r = h.getBoundingClientRect();
      this.zoom(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
    }, {passive: false});
  }
}

/* ---------- the tree ---------- */
function roleLabel(t, i, role, picks) {
  if (t === "3" && role === "certificate") return picks["3"].findIndex(x => x[1] === "certificate") === i ? "Primary certification" : "Alternative certification";
  return ROLE[role] || role;
}
/* Faculty preview of a proposed change: added and moved courses are marked, removed ones stay on the map as ghosts. */
const previewMark = (p, t, name) => !PREVIEW ? "" : PREVIEW.added && PREVIEW.added.has(`${p.key}|${t}|${name}`) ? "added"
  : PREVIEW.moved && PREVIEW.moved.has(`${p.key}|${t}|${name}`) ? "moved" : "";
const ghostsOf = (p, t) => (PREVIEW && PREVIEW.removed && PREVIEW.removed[p.key] && PREVIEW.removed[p.key][t]) || [];
function courseNode(p, t, i, name, role, picks) {
  const c = CAT[name], mark = previewMark(p, t, name);
  const kids = (c.modules || []).map((m, j) => ({id: `m:${p.key}:${t}:${i}:${j}`, kind: "module", label: m.title, data: {course: name, module: m},
    children: (m.topics || []).map((x, k) => ({id: `x:${p.key}:${t}:${i}:${j}:${k}`, kind: "topic", label: x, data: {course: name, module: m}}))}));
  return {id: `c:${p.key}:${t}:${i}`, kind: t === "3" ? "cert" : "course", cls: "r-" + role + (mark ? " lp-" + mark : ""), label: c.name,
    sub: `${mark === "added" ? "Proposed · " : mark === "moved" ? "Moved · " : ""}${roleLabel(t, i, role, picks)} · relevance ${score(p, name).toFixed(2)}`, data: {path: p.key, tier: t, index: i, name, role}, children: kids};
}
function ghostNode(p, t, name, role) {
  return {id: `g:${p.key}:${t}:${name}`, kind: t === "3" ? "cert" : "course", cls: `r-${role} lp-removed`, label: name,
    sub: `Proposed removal · relevance ${score(p, name).toFixed(2)}`, data: {path: p.key, tier: t, name, role, ghost: true}, children: []};
}
function pathNode(p) {
  const picks = picksOf(p), cov = coverage(p, picks);
  const tiers = TIERS.filter(t => picks[t].length || ghostsOf(p, t).length).map(t => {
    const core = picks[t].filter(x => x[1] !== "readiness").length, opt = picks[t].length - core;
    const sub = t === "0" ? "Orientation, every path" : t === "3" ? `${core} program${core > 1 ? "s" : ""}` + (p.weak ? " · limited match" : "") : `${core} courses` + (opt ? ` + ${opt} optional` : "");
    return {id: `t:${p.key}:${t}`, kind: "tier", label: t === "0" ? "Start here" : `Tier ${t}: ${TIER[t]}`, sub,
      data: {path: p.key, tier: t}, children: picks[t].map(([n, role], i) => courseNode(p, t, i, n, role, picks)).concat(ghostsOf(p, t).map(([n, role]) => ghostNode(p, t, n, role)))};
  });
  const retired = p.status === "retired", fresh = PREVIEW && PREVIEW.newPaths && PREVIEW.newPaths.has(p.key);
  return {id: `p:${p.key}`, kind: "path", cls: retired ? "lp-retired" : fresh ? "lp-added" : "", label: p.name,
    sub: retired ? "Retired · hidden from students" : `${fresh ? "Proposed new path · " : ""}${fmt(postingsOf(p))} postings${MODE === "faculty" ? ` · skill coverage ${covText(cov)}` : ""}`, data: {path: p.key}, children: tiers};
}
function buildRoot() {
  return {id: "root", kind: "root", label: "TEC Learning Paths", sub: `${D.paths.length} paths · ${D.areas.length} career areas`, open: true, data: {root: true},
    children: D.areas.map(a => {
      const ps = D.paths.filter(p => p.area === a.key);
      return {id: `a:${a.key}`, kind: "area", fill: a.fill, fg: a.fg, line: a.line, label: a.name, sub: `${ps.length} path${ps.length > 1 ? "s" : ""} · ${fmt(areaPostingsOf(a))} postings`,
        data: {area: a.key}, children: ps.map(pathNode)};
    })};
}
function refreshPath(key) {
  const p = byKey[key], node = map.byId.get(`p:${key}`); if (!node) return;
  const open = new Set(); const walk = n => { if (n.open) open.add(n.id); (n.children || []).forEach(walk); }; walk(node);
  const fresh = pathNode(p);
  const mark = n => { if (open.has(n.id)) n.open = true; (n.children || []).forEach(mark); }; mark(fresh);
  node.label = fresh.label; node.sub = fresh.sub; node.cls = fresh.cls; node.children = fresh.children; node.open = open.has(node.id);
  map.index(); map.update(true);
}

/* ---------- details panel ---------- */
const ph = document.getElementById("ph"), pb = document.getElementById("pb");
let lastChange = null;
const mi = id => `<button class="mi" type="button" aria-expanded="false" aria-controls="${id}" aria-label="How this is calculated">i</button>`;
function crumbs(n) {
  const out = []; let a = n.parent;
  while (a) { out.unshift(a); a = a.parent; }
  return `<div class="crumbs">${out.map(a => `<button type="button" data-go="${esc(a.id)}">${esc(a.label)}</button>`).join("<span>›</span>")}</div>`;
}
function head(kicker, title, n) { ph.innerHTML = `${n ? crumbs(n) : ""}<span class="kicker">${esc(kicker)}</span><h3>${esc(title)}</h3>`; }
const COVERAGE_HOW = "Skill coverage is the share of the 20 skills most requested in this path's job postings that the core path teaches, weighted by how often each skill is requested. The core path is the orientation, the Tier 1 and Tier 2 slots, the main certification and the Tier 3 course; optional, trending and elective courses and the alternative certification are extras and do not count. What a course teaches is taken from its TEC course plan or certificate page: a skill counts only where the document devotes a module, lesson, learning objective or exercise to it, backed by a quoted passage. O*NET data is not used in this figure, which is computed from the 10,512-posting analysis snapshot.";
const RELEVANCE_HOW = "Relevance is a score from 0 to 1 for this course and this path, computed from the 10,512-posting analysis snapshot: the strongest of the course's evidence. Postings: the share of the path's postings that request the skill the course teaches. O*NET core tasks: how directly the course prepares for the core tasks of the path's occupations, weighted by each task's O*NET importance and each occupation's share of the postings. O*NET In Demand: how often O*NET lists the tool as in demand for these roles (discounted to 0.8, as it is rarely stated in postings). O*NET importance: the rating of a skill, knowledge area or ability for these roles, rescaled from the 2.5–4.5 range. Career-readiness courses carry a fixed 0.35.";
const ROLE_WHY = {
  orientation: "Start here: the AYCE Digital orientation, included first in every path by program design.",
  career: "Career-specific: its relevance to this path is well above its average relevance across all learning paths.",
  foundation: "Foundation: among the highest-relevance remaining courses for this path (0.15 or more), and broadly applicable across careers.",
  employability: "Employability: a career-readiness course included in every path by program design.",
  readiness: "Optional career readiness: a further job-search course offered in every path." + (MODE === "faculty" ? " It is optional and does not count toward skill coverage." : " It is optional."),
  course: "Tier 3 course: a standalone university course included because it is clearly distinctive to this path, with relevance at least 0.20 above its average across all paths.",
  elective: "Elective: no path selected this course on relevance alone, so it is placed in the path where it is most distinctive. This keeps every course in the TEC folders in at least one path.",
  swapped: "Substituted: selected manually in place of the recommended course."};
function whyText(p, picks, t, i, role, name) {
  if (role === "certificate") {
    const first = picks["3"].findIndex(x => x[1] === "certificate");
    if (first === i) return "The Tier 3 certification with the highest relevance to this path." + tieNote(p, picks, name);
    return "A second certification, offered as an alternative because it is also relevant to this path (0.15 or more)." + tieNote(p, picks, name);
  }
  if (role === "trending") {
    let s = `Trending: AI is requested in ${pct(p.trend.ai_postings)} of this path's job postings, and AI skills appear in the postings of every one of the ${D.paths.length} paths.`;
    if (p.trend.ai_hot_tools > 0) s += ` O*NET also lists AI or machine-learning tools as hot technologies for ${pct(p.trend.ai_hot_tools)} of these roles.`;
    return s + " Added to every path whose main certification is not already this one.";
  }
  return ROLE_WHY[role] || "";
}
function tieNote(p, picks, name) {
  const certs = picks["3"].filter(x => x[1] === "certificate").map(x => x[0]);
  const ties = certs.filter(n => n !== name && Math.abs(score(p, n) - score(p, name)) < 1e-9);
  if (!ties.length) return "";
  return ` It ties with ${ties.map(esc).join(", ")} on relevance; tied programs are ordered by the path's O*NET Job Zone (mean ${p.jz.mean}): entry-level programs first below Job Zone 3.5, longer programs first above it.`;
}
function relBlock(p, name, id) {
  const s = score(p, name);
  return `<div class="rel"><span class="v num">${s.toFixed(2)}</span><span style="display:grid;gap:6px"><span class="lab">Relevance to this path ${mi(id)}</span><span class="scorebar" aria-hidden="true"><i style="width:${Math.round(s * 100)}%"></i></span></span></div>
    <div class="explain" id="${id}" hidden>${RELEVANCE_HOW}</div>`;
}
function statusLine(c) {
  if (c.status === "no-plan") return `<div class="note gap">No course plan for this course was found in the TEC course folders${MODE === "faculty" ? ", so it contributes nothing to skill coverage" : ""}.</div>`;
  if (c.status === "pending") return `<div class="note pend">This course's plan is still being reviewed${MODE === "faculty" ? "; its skills will count toward coverage once confirmed" : ""}.</div>`;
  if (c.kind === "certificate" && !(c.modules || []).length) return `<div class="note weak"><b>Content not yet published.</b> The program has released only this certificate's title${MODE === "faculty" ? ", so it adds nothing to skill coverage" : ""}. Its relevance is judged from the title alone.</div>`;
  return "";
}
/* ---------- what the job involves: the O*NET profile of the path's main occupations ---------- */
const PROFILES = Object.assign({}, D.profiles || {});
let profTab = {};                 // path -> the occupation its panel shows
const profTried = new Set();
/* learning_paths_server.profile_codes: of the path's task-fit occupations, those with at least 15% of its postings in
   the analysis (up to 3), else its top 3. share: from the path's own occupation counts (a task-fit weight is a share
   of the chosen occupations' postings only); null when the occupation is not among them. */
function profileCodes(p) {
  const n = Object.fromEntries((p.occupations || []).map(([t, k]) => [t, k]));
  const ranked = (p.taskOccupations || []).slice().sort((a, b) => b.weight - a.weight || a.code.localeCompare(b.code))
    .map(o => ({...o, share: p.postings && n[o.title] != null ? n[o.title] / p.postings : null}));
  const big = ranked.filter(o => o.share != null && o.share >= 0.15).slice(0, 3);
  return big.length ? big : ranked.slice(0, 3);
}
async function loadProfiles(codes) {
  try {
    const r = await fetch("/api/learning-paths/profiles?codes=" + encodeURIComponent(codes.join(",")), {headers: {accept: "application/json"}});
    if (!r.ok) return false;
    Object.assign(PROFILES, (await r.json()).profiles || {});
    return true;
  } catch (e) { return false; }
}
function profileHtml(p) {
  const occ = profileCodes(p);
  if (!occ.length) return "";
  const cur = occ.find(o => o.code === profTab[p.key]) || occ[0], pr = PROFILES[cur.code];
  const list = xs => xs.map(esc).join(" · ");
  const tabs = occ.length > 1 ? `<div class="op-tabs" role="tablist" aria-label="Main occupations in this path">${occ.map(o => `<button type="button" role="tab" aria-selected="${o === cur}" data-occ="${esc(o.code)}">${esc(o.title)}${MODE === "faculty" && o.share != null ? ` <span class="num">${pct(o.share)}</span>` : ""}</button>`).join("")}</div>` : "";
  const jz = pr && pr.jz && D.jobZones ? D.jobZones[String(Math.max(2, pr.jz))] : null;
  const body = !pr ? `<p class="muted">O*NET's profile of this occupation could not be loaded here.</p>` : `<p>${esc(pr.desc)}</p>
    <div class="kv">
      ${pr.also.length ? `<div><b>Also called</b><span>${list(pr.also)}</span></div>` : ""}
      ${pr.tasks.length ? `<div><b>On the job, you would</b><ul class="op-tasks">${pr.tasks.map(t => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}
      ${pr.tech.length ? `<div><b>Technology</b><span>${list(pr.tech)}</span></div>` : ""}
      ${jz ? `<div><b>Education</b><span>${esc(jz.name)}. ${esc(jz.education)}${pr.edu ? ` Most often reported: ${esc(pr.edu[0])} (${pr.edu[1]}%).` : ""}</span></div>` : ""}
      ${pr.skills.length ? `<div><b>Skills</b><span>${list(pr.skills)}</span></div>` : ""}
      ${pr.knowledge.length ? `<div><b>Knowledge</b><span>${list(pr.knowledge)}</span></div>` : ""}
      ${pr.interests.length || pr.styles.length ? `<div><b>Personality</b><span>${pr.interests.length ? `Interests: ${list(pr.interests)}.` : ""}${pr.styles.length ? ` Work styles: ${list(pr.styles)}.` : ""}</span></div>` : ""}
    </div>`;
  const shareLine = MODE === "faculty"
    ? (occ.length > 1 ? "Main occupations, with their share of the path's postings in the analysis" : cur.share != null ? `${pct(cur.share)} of the path's postings in the analysis` : "")
    : (occ.length > 1 ? "Main occupations in this path" : "");
  return `<div class="op-h"><span class="kicker">What this job involves</span>${shareLine ? `<span class="op-share">${shareLine}</span>` : ""}</div>${tabs}
    <h4 class="op-t">${esc(cur.title)}</h4>${body}
    <p class="op-src">From ${esc(D.onetSource)}. O*NET describes U.S. occupations; tasks and preparation in African job markets may differ. <a href="https://www.onetonline.org/link/summary/${encodeURIComponent(cur.code)}" target="_blank" rel="noopener">See ${esc(cur.title)} on O*NET OnLine</a></p>`;
}
function mountProfile(p) {
  const host = pb.querySelector("[data-op]"); if (!host) return;
  host.innerHTML = profileHtml(p);
  host.querySelectorAll("[data-occ]").forEach(b => b.onclick = () => { profTab[p.key] = b.dataset.occ; mountProfile(p); host.querySelector(`[data-occ="${CSS.escape(b.dataset.occ)}"]`).focus(); });
  // a path faculty added or gave new jobs: its occupations' profiles are served by the dashboard
  const missing = profileCodes(p).map(o => o.code).filter(c => !PROFILES[c] && !profTried.has(c));
  if (missing.length) { missing.forEach(c => profTried.add(c)); loadProfiles(missing).then(ok => { if (ok && pb.contains(host)) mountProfile(p); }); }
}

function pathPanel(p) {
  const picks = picksOf(p), cov = coverage(p, picks), isCustom = !!custom[p.key];
  const occ = p.occupations.map(([o, n]) => `${esc(o)} <span class="num">(${fmt(n)})</span>`).join(" · ");
  const live = LIVE && LIVE.paths && LIVE.paths[p.key] != null;
  pb.innerHTML = `
    ${lastChange && lastChange.path === p.key ? toastHtml() : ""}
    ${MODE === "faculty" ? `<div class="metric"><span class="big num ${cov.pending ? "pending" : ""}">${cov.pending ? "Pending" : pct(cov.value)}</span><span class="lab">Skill coverage ${mi("cov-how")}</span>${cov.pending ? `<span class="muted">Shown once the course plans of all selected courses have been reviewed.</span>` : `<span class="bar" aria-hidden="true"><i style="width:${(cov.value * 100).toFixed(1)}%"></i></span>`}</div>
    <div class="explain" id="cov-how" hidden>${COVERAGE_HOW}</div>` : ""}
    <section class="op" data-op aria-label="What this job involves, from O*NET"></section>
    <p><b class="num">${fmt(postingsOf(p))} job postings</b>${live ? " on the dashboard now" : ""}. In the ${fmt(D.postings)}-posting analysis: ${fmt(p.postings)}, across ${occ}.</p>
    <p>${esc(p.why)}</p>
    <p class="muted">AI is requested in <b>${pct(p.trend.ai_postings)}</b> of this path's postings.${p.trend.ai_hot_tools > 0 ? ` O*NET lists AI or machine-learning tools as hot technologies for ${pct(p.trend.ai_hot_tools)} of its roles.` : ""}</p>
    ${p.weak ? `<div class="note weak"><b>Limited certification match.</b> No Tier 3 certification in the TEC folders closely matches this career (highest relevance: ${score(p, (picks["3"].find(x => x[1] === "certificate") || picks["3"][0])[0]).toFixed(2)}).</div>` : ""}
    ${MODE === "faculty" ? `<div class="note gap"><b>Identified catalogue gap:</b> ${esc(p.gap)}</div>` : ""}
    ${MODE === "student" ? `<div class="btnrow"><button class="pill gold small" id="reset" type="button" ${isCustom ? "" : "disabled"}>Restore recommended selection</button>
      <span class="status">${isCustom ? "Modified selection, stored in this browser only." : "Recommended selection. Open a course to substitute it."}</span></div>` : ""}`;
  wire();
  mountProfile(p);
  const r = document.getElementById("reset");
  if (r) r.addEventListener("click", () => { delete custom[p.key]; save(); lastChange = null; refreshPath(p.key); renderMatrix(); showFor(map.byId.get(`p:${p.key}`)); });
}
const SUBSTITUTABLE = new Set(["career", "foundation", "employability", "certificate", "course", "elective", "swapped"]);
function coursePanel(n) {
  const {path, tier, index, name, role} = n.data, p = byKey[path], c = CAT[name], picks = picksOf(p);
  const taught = Object.keys(c.skills || {});
  const quotes = taught.slice(0, 3).map(s => { const e = c.evidence[s]; return `<div class="quote"><b>${esc(s)}</b> · ${esc(c.skills[s])}<br>“${esc(e[0])}”<cite>${esc(docName(e[1]))}</cite></div>`; }).join("");
  const hot = hotShare(p, name), tools = (c.tools || []).map(t => t.replace(" software", ""));
  pb.innerHTML = `
    ${lastChange && lastChange.path === path ? toastHtml() : ""}
    <div class="chips"><span class="chip c-tier">${tier === "0" ? "Start here" : "Tier " + tier}</span><span class="chip c-${role === "certificate" ? "certificate" : role}">${roleLabel(tier, index, role, picks)}</span>${(c.codes || []).filter(x => x && !/^T3-/.test(x)).map(x => `<span class="chip">${esc(x)}</span>`).join("")}${c.level ? `<span class="chip">${esc(c.level)} level</span>` : ""}</div>
    ${relBlock(p, name, "rel-how")}
    <div class="kv">
      <div><b>Why it is in this path</b><span>${whyText(p, picks, tier, index, role, name)}</span></div>
      <div><b>Evidence</b><span>${esc(basis(p, name))}</span></div>
      ${taskFit(p, name) != null ? `<div><b>${basis(p, name).startsWith("O*NET core tasks") ? "O*NET core-task fit by occupation" : `O*NET core-task fit: ${taskFit(p, name).toFixed(2)}`}</b><span>How directly the course prepares for the core tasks of this path's occupations, weighted by task importance: ${taskBy(p, name).map(([t, w, f]) => `${esc(t)} ${f.toFixed(2)} (${pct(w)} of postings)`).join("; ")}.</span></div>` : ""}
      ${hot != null && tools.length ? `<div><b>O*NET trending (Hot Technology)</b><span>O*NET flags ${esc(tools.join(" or "))} as a hot technology for ${pct(hot)} of this path's roles.</span></div>` : ""}
      <div><b>Course content</b><span>${esc(c.summary || c.desc)}</span></div>
      ${(c.duration || c.effort) ? `<div><b>Duration</b><span>${esc(c.duration || c.effort)}</span></div>` : ""}
      ${c.status === "verified" && taught.length ? `<div><b>Skills taught, from the course documents</b><span>${taught.map(esc).join(", ")}</span></div>` : ""}
    </div>
    ${quotes ? `<div style="display:grid;gap:10px"><b style="font-size:13px">From the course documents</b>${quotes}</div>` : ""}
    ${statusLine(c)}
    ${SUBSTITUTABLE.has(role) ? `<div class="btnrow"><button class="pill gold" id="subst" type="button">Substitute this course</button></div>` : ""}
    ${(c.source || []).length ? `<div class="muted">Source: ${c.source.slice(0, 2).map(s => esc(docName(s))).join("; ")}</div>` : ""}`;
  wire();
  const sb = document.getElementById("subst"); if (sb) sb.addEventListener("click", () => openSubst(n));
}
function tierPanel(n) {
  const {path, tier} = n.data, p = byKey[path], picks = picksOf(p);
  const rows = picks[tier].map(([nm, role], i) => `<div class="row2"><i class="slot s-${role}"></i><span><button class="linkish" type="button" data-go="c:${p.key}:${tier}:${i}">${esc(nm)}</button><small>${roleLabel(tier, i, role, picks)}</small></span><span class="v num">${score(p, nm).toFixed(2)}</span></div>`).join("");
  const text = {"0": "The AYCE Digital orientation: how the platform and its three tiers work, and a personal learning plan. Every path starts here.",
    "1": "Six short, self-paced courses that build digital and workplace foundations.",
    "2": "Up to twelve applied courses that develop job-ready skills, including three employability courses for the job search, one Excel course at intermediate level, and optional career-readiness courses.",
    "3": "The certification with the highest relevance to this path, an alternative where relevant, a standalone Tier 3 course where one clearly fits, the trending AI in Business Certificate, and any elective placed here so that every course is covered."}[tier];
  pb.innerHTML = `<p>${text}</p>
    <div><div class="muted" style="display:flex;justify-content:space-between"><span>Course and role</span><span>Relevance</span></div><div class="rows" style="margin-top:6px">${rows}</div></div>`;
}
function showFor(n) {
  if (!n) return;
  const d = n.data || {};
  if (d.root) {
    head("Overview", "TEC Learning Paths", null);
    pb.innerHTML = `<p>${D.paths.length} learning paths in ${D.areas.length} career areas, built from ${fmt(D.postings)} job postings and the ${D.catalog.length} courses and certificates in the TEC course folders.</p>
      <p class="muted">Open a career area to see its paths, then open a path to see its tiers and courses. Select any branch to see its details here.</p>`;
  } else if (d.area) {
    const ps = D.paths.filter(p => p.area === d.area);
    head("Career area", areaName[d.area], n);
    pb.innerHTML = `<div class="rows">${ps.map(p => `<div class="row2"><span></span><span><button class="linkish" type="button" data-go="p:${p.key}">${esc(p.name)}</button><small>${MODE === "faculty" ? `Skill coverage ${covText(coverage(p, picksOf(p)))}` : esc(profileCodes(p).map(o => o.title).join(" · "))}${p.weak ? " · limited certification match" : ""}</small></span><span class="v num">${fmt(postingsOf(p))}</span></div>`).join("")}</div><div class="muted">Right-hand figures are job postings classified to each path${LIVE ? ", live from the dashboard" : ""}. The area holds ${fmt(areaPostingsOf(D.areas.find(a => a.key === d.area)))} postings: one that fits two of its paths is counted in each path, but once in the area.</div>`;
  } else if (n.kind === "path") { head("Learning path · " + areaName[byKey[d.path].area], byKey[d.path].name, n); pathPanel(byKey[d.path]); }
  else if (n.kind === "tier") { head("Learning path · " + byKey[d.path].name, n.label, n); tierPanel(n); }
  else if (d.ghost) { head("Proposed removal · " + byKey[d.path].name, d.name, n); pb.innerHTML = `<p>This course is in the current draft and the proposal removes it from this tier.</p>${relBlock(byKey[d.path], d.name, "rel-how")}`; }
  else if (n.kind === "course" || n.kind === "cert") { head((d.tier === "0" ? "Start here" : d.tier === "3" ? "Tier 3" : "Tier " + d.tier + " course") + " · " + byKey[d.path].name, d.name, n); coursePanel(n); }
  else if (n.kind === "module" || n.kind === "topic") {
    const c = CAT[d.course], m = d.module;
    head("Course module · " + c.name, m.title, n);
    pb.innerHTML = `${(m.topics || []).length ? `<div><b>Topics</b><ul style="margin:8px 0 0;padding-left:20px">${m.topics.map(t => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}<div class="muted">From: ${(c.source || []).slice(0, 2).map(s => esc(docName(s))).join("; ")}</div>`;
  }
  wire();
  if (LP.hooks.panel) LP.hooks.panel(n, {ph, pb});
}
function wire() {
  for (const host of [ph, pb]) {
    host.querySelectorAll("[data-go]").forEach(b => b.onclick = () => goTo(b.dataset.go));
    host.querySelectorAll(".mi").forEach(b => b.onclick = () => { const t = document.getElementById(b.getAttribute("aria-controls")); const open = t.hidden; t.hidden = !open; b.setAttribute("aria-expanded", open); });
  }
  const u = document.getElementById("undo");
  if (u) u.onclick = () => { if (!lastChange) return; const {path, prev, node} = lastChange; if (prev) custom[path] = prev; else delete custom[path]; save(); lastChange = null; refreshPath(path); renderMatrix(); const m = map.byId.get(node); if (m) map.select(m); };
}
function toastHtml() { return `<div class="toast" role="status"><span>${esc(lastChange.msg)}</span><button type="button" id="undo">Undo</button></div>`; }
function goTo(id) {
  const n = map.byId.get(id); if (!n) return;
  let a = n.parent; while (a) { a.open = true; a = a.parent; }
  map.update(true); map.select(n); setTimeout(() => { map.reveal(n); map.focus(n); }, 320);
}

/* ---------- substitution dialog ---------- */
const sd = document.getElementById("sd");
let sdCtx = null;
/* Which catalogue courses can take a course's place: certificates for a certification, standalone Tier 3 courses
   for a Tier 3 course, career-readiness courses for an employability course, and otherwise the regular courses of the tier. */
function substitutes(tier, role, name) {
  const kind = CAT[name].kind;
  if (tier === "3") return D.catalog.filter(c => c.tier === 3 && c.kind === kind);
  if (role === "employability") return D.catalog.filter(c => String(c.tier) === tier && c.kind === "readiness");
  return D.catalog.filter(c => String(c.tier) === tier && c.kind === "course");
}
function openSubst(n) {
  const {path, tier, index, name, role} = n.data, p = byKey[path], picks = picksOf(p);
  const used = new Set(picks[tier].map(x => x[0]));
  const before = coverage(p, picks);
  const keep = tier === "3" ? role : (role === "employability" ? "employability" : "swapped");
  const pool = substitutes(tier, role, name).filter(c => !used.has(c.name)).map(c => {
    const trial = Object.fromEntries(TIERS.map(t => [t, picks[t].slice()]));
    trial[tier][index] = [c.name, keep];
    return {c, s: score(p, c.name), after: coverage(p, trial)};
  }).sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name));
  sdCtx = {n, p, tier, index, name, pool, before, keep};
  document.getElementById("sd-kicker").textContent = `Substitute a course · ${tier === "0" ? "Start here" : "Tier " + tier} · ${p.name}`;
  document.getElementById("sd-title").textContent = `Replace “${name}”`;
  const cur = CAT[name];
  document.getElementById("sd-current").innerHTML = `<div><span class="tag">Current course</span><span class="sd-name">${esc(name)}<small>${esc(cur.summary || cur.desc)}</small></span></div>
    <span class="sd-score"><span class="scorebar"><i style="width:${Math.round(score(p, name) * 100)}%"></i></span><span class="num">${score(p, name).toFixed(2)}</span></span>
    <span class="sd-cov">${before.pending ? "Pending" : pct(before.value)}<small class="same">current coverage</small></span>`;
  sd.classList.toggle("nocov", before.pending || MODE !== "faculty");
  const what = tier === "3" ? (CAT[name].kind === "certificate" ? "certification" : "Tier 3 course") : (role === "employability" ? "career-readiness course" : `Tier ${tier} course`);
  document.getElementById("sd-help").textContent = `Choose a ${what} to take its place in this path. Options are ordered by relevance to ${p.name} on a scale of 0 to 1. ` +
    (MODE !== "faculty" ? "" : before.pending ? "Skill coverage after the change will appear here once the course plans have been reviewed. " : "The last column shows the path's skill coverage after the change. ") + "Courses already in this tier are not listed.";
  document.getElementById("sd-list").innerHTML = pool.length ? pool.map(({c, s, after}, i) => {
    let delta = "", cls = "same";
    if (after.pending || before.pending) delta = "pending review";
    else { const d = Math.round(after.value * 100) - Math.round(before.value * 100); cls = d > 0 ? "up" : d < 0 ? "down" : "same"; delta = d > 0 ? `+${d} points` : d < 0 ? `−${-d} points` : "no change"; }
    return `<label class="sd-row" data-i="${i}"><input type="radio" name="alt" value="${i}" aria-label="${esc(c.name)}, relevance ${s.toFixed(2)}">
      <span class="sd-name">${esc(c.name)}<small>${esc(c.summary || c.desc)}</small></span>
      <span class="sd-score"><span class="scorebar" aria-hidden="true"><i style="width:${Math.round(s * 100)}%"></i></span><span class="num">${s.toFixed(2)}</span></span>
      <span class="sd-cov">${after.pending ? "Pending" : pct(after.value)}<small class="${cls}">${delta}</small></span></label>`;
  }).join("") : `<p class="sd-help" style="padding:18px 0">Every other ${what} is already in this tier.</p>`;
  const ok = document.getElementById("sd-ok"), sum = document.getElementById("sd-sum");
  ok.disabled = true; sum.textContent = "Select a course to compare.";
  sd.querySelectorAll(".sd-row input").forEach(inp => inp.addEventListener("change", () => {
    sd.querySelectorAll(".sd-row").forEach(r => r.classList.toggle("on", r.dataset.i === inp.value));
    const x = pool[+inp.value]; ok.disabled = false;
    sum.innerHTML = `Replace <b>${esc(name)}</b> (${score(p, name).toFixed(2)}) with <b>${esc(x.c.name)}</b> (${x.s.toFixed(2)})` +
      (x.after.pending || before.pending || MODE !== "faculty" ? "." : `. Skill coverage ${pct(before.value)} → ${pct(x.after.value)}.`);
  }));
  sd.returnValue = "";
  sd.showModal();
  const first = sd.querySelector(".sd-row input"); if (first) first.focus();
}
sd.addEventListener("close", () => {
  if (sd.returnValue !== "ok" || !sdCtx) return;
  const sel = sd.querySelector(".sd-row input:checked"); if (!sel) return;
  const {n, p, tier, index, name, pool, keep} = sdCtx, x = pool[+sel.value];
  if (MODE === "faculty") {   // faculty: a proposal for the draft, shown on the map for approval (faculty.js)
    if (LP.hooks.substitute) LP.hooks.substitute({path: p.key, tier, index, from: name, to: x.c.name, role: n.data.role});
    return;
  }
  const pk = picksOf(p), prev = custom[p.key] ? JSON.parse(JSON.stringify(custom[p.key])) : null;
  const next = Object.fromEntries(TIERS.map(t => [t, pk[t].slice()]));
  next[tier][index] = [x.c.name, keep];
  custom[p.key] = next; save();
  lastChange = {path: p.key, prev, node: n.id, msg: `${name} was replaced by ${x.c.name}.`};
  refreshPath(p.key); renderMatrix();
  const m = map.byId.get(n.id); if (m) map.select(m);
});

/* ---------- facts, matrix, FAQ ---------- */
function renderFacts() {
  const jobs = LIVE ? [fmt(LIVE.totalJobs), "job postings on the dashboard"] : [fmt(D.postings), "job postings analyzed"];
  const cls = LIVE ? [fmt(LIVE.classifiedJobs), "classified to an O*NET occupation"] : [fmt(D.mapped), "classified to an O*NET occupation"];
  document.getElementById("facts").innerHTML = [
    [D.paths.length, "learning paths"], [D.areas.length, "career areas"], [D.catalog.length, "TEC courses and certificates"], jobs, cls]
    .map(([b, s]) => `<div class="fact"><b class="num">${b}</b><span>${s}</span></div>`).join("");
  const lb = document.getElementById("livebar");
  if (lb) {
    lb.classList.toggle("on", !!LIVE);
    const ver = MODE === "student" && VERSION ? ` <span><b>Approved version ${fmt(VERSION.number)}</b>${VERSION.approvedAt ? `, ${esc(when(VERSION.approvedAt))}` : ""}.</span>` : "";
    lb.innerHTML = (LIVE
      ? `<span class="dot" aria-hidden="true"></span><span><b>Live from the dashboard</b>: ${fmt(LIVE.totalJobs)} job postings, last synced ${esc(when(LIVE.lastUpdatedAt))}. Path counts update as new postings are classified to O*NET occupations${LIVE.awaitingClassification ? ` (${fmt(LIVE.awaitingClassification)} awaiting classification)` : ""}. Course relevance${MODE === "faculty" ? " and skill coverage use" : " uses"} the ${fmt(D.postings)}-posting analysis.</span>`
      : `<span class="dot" aria-hidden="true"></span><span><b>Analysis snapshot</b>: ${fmt(D.postings)} job postings (${esc(D.live.snapshot)}). Opened from the dashboard, this page shows the dashboard's live job counts.</span>`) + ver;
  }
  const n1 = (D.paths[0].picks["1"] || []).length;
  const word = n => ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"][n] || fmt(n);
  // The courses were chosen from the analysis snapshot; the dashboard's live total is a separate, newer figure.
  document.getElementById("herop").textContent = `${D.paths.length} learning paths built from the TEC course folders. Each path starts with the AYCE Digital orientation and selects ${word(n1)} Tier 1 courses, up to twelve Tier 2 courses and a Tier 3 certification, chosen from the evidence in ${fmt(D.postings)} job postings across Africa and the O*NET profiles of their occupations.${LIVE && LIVE.totalJobs !== D.postings ? ` The dashboard now holds ${fmt(LIVE.totalJobs)} postings, and the job counts below are live.` : ""}`;
  document.getElementById("foot").innerHTML = `<b>TEC Learning Paths.</b> Demand evidence: ${fmt(D.postings)} job postings analyzed from the Africa Skills Observatory${LIVE ? ` (${fmt(LIVE.totalJobs)} on the dashboard now)` : ""}, classified to O*NET occupations. Course evidence: the TEC course folders. Occupational profiles: ${esc(D.onetSource)}.`;
}
const tip = document.getElementById("tip");
function showTip(e, html) { tip.innerHTML = html; tip.style.display = "block"; tip.style.left = Math.min(e.clientX + 14, innerWidth - 330) + "px"; tip.style.top = Math.min(e.clientY + 14, innerHeight - 110) + "px"; }
let current = null;
function renderMatrix() {
  const hd = `<thead><tr><th class="cn">Course</th>${D.paths.map(p => `<th class="${p.key === current ? "colsel" : ""}"><button type="button" data-k="${p.key}" aria-pressed="${p.key === current}">${esc(p.short)}</button></th>`).join("")}<th>Paths</th></tr></thead>`;
  let body = "";
  for (const t of [0, 1, 2, 3]) {
    body += `<tr class="tierrow"><td colspan="${D.paths.length + 2}">${t === 0 ? "Start here" : `Tier ${t} · ${TIER[t]}`}</td></tr>`;
    const inTier = c => t === 0 ? c.kind === "orientation" : (c.tier === t && c.kind !== "orientation");
    const rows = D.catalog.filter(inTier).map(c => {
      let n = 0;
      const cells = D.paths.map(p => {
        const hit = picksOf(p)[String(t)].find(x => x[0] === c.name); if (hit) n++;
        const role = hit ? hit[1] : null;
        return `<td class="cell ${p.key === current ? "colsel" : ""}" data-p="${p.key}" data-c="${esc(c.name)}" data-r="${role || ""}">${role ? `<i class="slot s-${role}"></i>` : ""}</td>`;
      }).join("");
      return {n, html: `<tr><td class="cn" title="${esc(c.desc)}">${esc(c.name)}</td>${cells}<td class="cnt num">${n}</td></tr>`};
    }).sort((a, b) => b.n - a.n);
    body += rows.map(r => r.html).join("");
  }
  const mx = document.getElementById("mx");
  mx.innerHTML = hd + `<tbody>${body}</tbody>`;
  mx.querySelectorAll("thead button").forEach(b => b.addEventListener("click", () => { openPath(b.dataset.k); document.getElementById("paths").scrollIntoView({behavior: "smooth"}); }));
  mx.querySelectorAll("td.cell").forEach(td => {
    td.addEventListener("mousemove", e => { const p = byKey[td.dataset.p], nm = td.dataset.c; showTip(e, `<b>${esc(nm)}</b><br>${esc(p.name)}: ${td.dataset.r ? ROLE[td.dataset.r] : "not selected"}<br>Relevance ${score(p, nm).toFixed(2)} · ${esc(basis(p, nm))}`); });
    td.addEventListener("mouseleave", () => tip.style.display = "none");
  });
}
const FAQ = () => {
  const s = D.stats || {}, r = D.rules || {};
  const kinds = {}; for (const c of D.catalog) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
  const t1 = D.catalog.filter(c => c.tier === 1).length, t2 = D.catalog.filter(c => c.tier === 2).length;
  return [
  ["What do the learning paths show?", `<p>Each learning path is a complete TEC program for one career: the AYCE Digital orientation, six Tier 1 courses, up to twelve Tier 2 courses and a Tier 3 certification, chosen for the occupations the path prepares for. The ${D.paths.length} paths are grouped into ${D.areas.length} career areas and together cover every job posting that could be classified to an occupation.</p><p>The catalogue is exactly the TEC course folders: ${t1} Tier 1 courses, ${t2} Tier 2 courses, ${kinds.certificate} Tier 3 certificates and ${kinds.t3course} standalone Tier 3 courses. Every one of them appears in at least one path.</p>`],
  ["Where does the demand evidence come from?", `<p>From ${fmt(D.postings)} job postings across Africa in the Africa Skills Observatory. Each posting was classified to one of the 1,016 occupation categories defined by O*NET; ${fmt(D.mapped)} received an occupation and the rest were withheld as unidentifiable. Candidate occupations were retrieved with an embedding model (Qwen3-Embedding-8B) and the final classification was made by a constrained decision model (OpenAI Decisions API). In blind validation, 92–100% of classifications were judged acceptable.</p><p>Each path covers a defined group of occupations. The posting figures on the paths add up to ${fmt(s.in_paths + s.counted_twice)} because ${fmt(s.counted_twice)} postings fit two paths and count on both; nearly all are developer postings whose titles match two software specialisms.</p>`],
  ["Are the job numbers live?", `<p>Yes, when the page is opened from the dashboard. The dashboard classifies every job posting it holds to an O*NET occupation with the same method, and classifies new postings each time it syncs; the page then counts each path's postings from the dashboard's database when it loads. Opened anywhere else, the page shows the ${fmt(D.postings)}-posting analysis snapshot (${esc(D.live.snapshot)}) and says so.</p><p>The course selection${MODE === "faculty" ? ", the relevance scores and skill coverage are" : " and the relevance scores are"} computed from the analysis snapshot, so that the paths stay stable and reproducible as new postings arrive.</p>`],
  ["How is each course chosen?", `<p>Every course receives a <b>relevance score between 0 and 1</b> for every path, from the evidence suited to its content:</p><ul><li><b>Technical courses:</b> the share of the path's postings that explicitly request the skill (for example Python, SQL or Salesforce).</li><li><b>Microsoft Office courses, ServiceNow and Workday:</b> the share of the path's roles for which O*NET identifies the tool as in demand, discounted to 0.8, since these tools are seldom named in the postings.</li><li><b>Interpersonal, cognitive and economics courses:</b> the O*NET importance rating of a skill, knowledge area or ability for the path's occupations.</li><li><b>Career-readiness courses</b> cannot be evaluated from job postings: three occupy the employability places in Tier 2 and the other four are listed as optional, by program design, with a fixed score of 0.35.</li></ul><p><b>Career-specific</b> places go to the courses whose relevance to the path most exceeds their average across all paths; <b>foundation</b> places go to the highest-scoring remaining courses. Both require a relevance of at least ${r.min_career}, so a tier can hold fewer courses than its slots. Each path has <b>one Excel course</b>, at intermediate level.</p><p>In Tier 3, the <b>certification</b> is the program with the highest relevance, and an <b>alternative</b> is offered when a second also reaches ${r.min_career}; programs with equal relevance are ordered by the path's O*NET Job Zone. A standalone <b>Tier 3 course</b> is added only where it is clearly distinctive (relevance at least 0.20 above its average). The <b>AI in Business Certificate</b> is the trending pick in every path whose main certification is not already that program. Finally, any course no path selected is added as an <b>elective</b> to the path where it is most distinctive, so that every course in the folders is used.</p>`],
  ["How is O*NET used?", `<p>O*NET 31.0 enters every course's relevance score:</p><ul><li><b>Core tasks:</b> for each path's occupations, the OpenAI Decisions API rates how directly the course prepares for the occupation's O*NET <b>core</b> tasks, listed with their importance (0–100), its Job Zone and SVP range. The ratings are weighted by each occupation's share of the path's postings.</li><li><b>Importance ratings</b> of skills, knowledge areas and abilities score the interpersonal, cognitive and economics courses.</li><li><b>In Demand</b> flags score office tools, ServiceNow and Workday, which postings seldom name.</li><li><b>Job Zone</b> orders certifications of equal relevance: entry-level programs first for paths whose roles average below Job Zone 3.5.</li><li><b>Hot Technology</b> flags are reported on each course as a trending indicator.</li></ul><p>Each path also shows what its main occupations involve, as O*NET describes them: the occupations with at least 15% of the path's postings in the analysis (otherwise its three largest). The description, titles also used, most important core tasks, Hot Technology tools, preparation (Job Zone and the education level most often reported), most important skills and knowledge areas, interest high-points and most distinctive work styles are O*NET's own, in its order of importance. O*NET's wage figures are U.S. Bureau of Labor Statistics data and are not shown.</p><p>Source: ${esc(D.onetSource)}.</p>`],
  ...(MODE === "faculty" ? [["How is skill coverage calculated?", `<p>${COVERAGE_HOW}</p>`]] : []),
  ["How do we know what each course teaches?", `<p>From the TEC course folders: the course plan of each course, and the one-page description, ABOUT page and course plans of each Tier 3 certificate. A skill is credited only where the document devotes a module, lesson, learning objective or exercise to it, with a passage quoted word for word, and every quotation is matched against the source text.</p><p>The original ${fmt(D.courseRecords.total - D.courseRecords.added)} course records were reviewed by an independent second reader. The ${fmt(D.courseRecords.added)} records added from the folders on 30 November 2026 (the orientation, three Tier 2 courses, four certificates and six standalone Tier 3 courses) were extracted and checked in one pass, without a second reader, and passed the same quotation checks. The AWS Machine Learning certificate has only a title published, so it teaches nothing that can be counted yet.</p>`],
  ["Why do some paths show a limited certification match?", `<p>For these careers, no Tier 3 certification in the TEC folders reaches a relevance of ${r.weak_certificate}. The highest-scoring certification is still shown, but the flag marks a gap in the certification catalogue rather than a weakness of the path.</p>`],
  ["What are the limitations?", `<ul><li>Job postings in the dataset contain titles and skill tags only; interpersonal skills are therefore assessed through O*NET's U.S. reference ratings rather than observed demand.</li><li>Some subjects have no term in the postings' skill vocabulary: economics, supply chain, ServiceNow and Workday among them. Their courses are scored from O*NET ratings or flags, or from neighbouring skills.</li><li>O*NET profiles describe U.S. occupations; preparation and tasks in African labour markets may differ.</li>${MODE === "faculty" ? "<li>Skill coverage counts named skills. It does not measure depth: a course that introduces a skill and one that practises it both count.</li>" : ""}<li>Course selection reflects the ${fmt(D.postings)}-posting analysis; live counts change how many postings each path has, not which courses it contains.</li></ul>`],
  ];
};
function renderFaq() {
  const items = FAQ(), host = document.getElementById("faq");
  const arrow = '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9h12M10 4l5 5-5 5"/></svg>', minus = '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 9h10"/></svg>';
  host.innerHTML = `<div class="faq-list">${items.map(([q, a], i) => `<button class="faq-q" type="button" aria-expanded="${i === 0}" data-i="${i}">${esc(q)}${i === 0 ? minus : arrow}</button><div class="faq-inline" ${i === 0 ? "" : "hidden"}>${a}</div>`).join("")}</div>
    <div class="faq-a" aria-live="polite"><div>${SQUIG}</div><h3>${esc(items[0][0])}</h3>${items[0][1]}</div>`;
  host.querySelectorAll(".faq-q").forEach(b => b.addEventListener("click", () => {
    const i = +b.dataset.i, wasOpen = b.getAttribute("aria-expanded") === "true";
    host.querySelectorAll(".faq-q").forEach((x, j) => { const on = j === i && !(wasOpen && innerWidth <= 900); x.setAttribute("aria-expanded", on); x.innerHTML = esc(items[j][0]) + (on ? minus : arrow); x.nextElementSibling.hidden = !on; });
    host.querySelector(".faq-a").innerHTML = `<div>${SQUIG}</div><h3>${esc(items[i][0])}</h3>${items[i][1]}`;
  }));
}

/* ---------- wiring ---------- */
let map;
function openPath(key) {
  const node = map.byId.get(`p:${key}`); if (!node) return;
  for (const p of D.paths) if (p.key !== key) { const o = map.byId.get(`p:${p.key}`); if (o) o.open = false; }
  for (const a of D.areas) { const o = map.byId.get(`a:${a.key}`); if (o) o.open = a.key === byKey[key].area; }
  node.open = true; current = key; map.update(true); map.select(node);
  setTimeout(() => map.reveal(node), 330);
  if (location.hash.slice(1) !== key) history.replaceState(null, "", "#" + key);
  document.getElementById("goto").value = key; renderMatrix();
}
/* Live counts: the dashboard's /api/learning-paths returns its current job total and each path's posting count.
   Any failure (a file:// page, another server, the dashboard unreachable) leaves the snapshot in place. */
async function loadLive() {
  if (!D.live || !D.live.url || location.protocol === "file:") return;
  try {
    // faculty mode counts the draft's paths (added paths included, retired ones out); students, the approved version's
    const r = await fetch(D.live.url + (MODE === "faculty" ? "?version=draft" : ""), {cache: "no-store", headers: {accept: "application/json"}});
    if (!r.ok) return;
    const j = await r.json();
    if (!j || typeof j.totalJobs !== "number" || !j.paths) return;
    LIVE = j;
  } catch (e) { return; }
  renderFacts();
  for (const a of D.areas) {
    const node = map.byId.get(`a:${a.key}`); if (!node) continue;
    const ps = D.paths.filter(p => p.area === a.key);
    node.sub = `${ps.length} path${ps.length > 1 ? "s" : ""} · ${fmt(areaPostingsOf(a))} postings`;
  }
  for (const p of D.paths) refreshPath(p.key);
  if (map.sel) showFor(map.byId.get(map.sel));
}
function init() {
  renderFacts(); renderFaq();
  map = new MindMap(document.getElementById("map"), {
    onSelect: n => { showFor(n); const k = n && n.data && n.data.path; if (k && k !== current) { current = k; document.getElementById("goto").value = k; renderMatrix(); } },
    onOpen: n => { if (n.kind === "path") for (const p of D.paths) if (`p:${p.key}` !== n.id) { const o = map.byId.get(`p:${p.key}`); if (o) o.open = false; } },
  });
  map.setRoot(buildRoot());
  const sel = document.getElementById("goto");
  fillGoto();
  sel.addEventListener("change", () => sel.value && openPath(sel.value));
  document.getElementById("zin").addEventListener("click", () => map.zoom(1.2));
  document.getElementById("zout").addEventListener("click", () => map.zoom(1 / 1.2));
  document.getElementById("zfit").addEventListener("click", () => map.fit(true));
  document.getElementById("collapse").addEventListener("click", () => {
    for (const n of map.byId.values()) n.open = n.id === "root"; map.update(true); map.select(map.root); setTimeout(() => map.fit(true), 320);
  });
  document.getElementById("openTiers").addEventListener("click", () => {
    const key = current || D.paths[0].key; openPath(key);
    for (const t of TIERS) { const n = map.byId.get(`t:${key}:${t}`); if (n) n.open = true; }
    map.update(true); setTimeout(() => map.reveal(map.byId.get(`p:${key}`)), 330);
  });
  addEventListener("hashchange", () => { const k = location.hash.slice(1); if (byKey[k] && k !== current) openPath(k); });
  const h = location.hash.slice(1);
  requestAnimationFrame(() => { if (byKey[h]) openPath(h); else { map.fit(false); map.select(map.root); } renderMatrix(); });
  loadLive();
}
function fillGoto() {
  const sel = document.getElementById("goto");
  sel.innerHTML = `<option value="">Go to a learning path…</option>` + D.areas.map(a => `<optgroup label="${esc(a.name)}">${D.paths.filter(p => p.area === a.key).map(p => `<option value="${p.key}">${esc(p.name)}</option>`).join("")}</optgroup>`).join("");
  if (current && byKey[current]) sel.value = current;
}
/* Re-render everything from D after a version or a preview is applied, keeping the open branches and the selection. */
function rebuild() {
  const open = new Set(), sel = map.sel;
  for (const n of map.byId.values()) if (n.open) open.add(n.id);
  const root = buildRoot();
  const mark = n => { if (open.has(n.id)) n.open = true; (n.children || []).forEach(mark); }; mark(root);
  map.setRoot(root);
  if (current && !byKey[current]) current = null;
  fillGoto(); renderMatrix(); renderFacts();
  const s = sel && map.byId.get(sel);
  map.select(s || map.root);
}
/* Students: the version faculty approved. Opened anywhere but the dashboard, or if it cannot be reached in time, the
   generated selection (version 1) stays. */
async function loadPublished() {
  if (!D.published || !D.published.url || location.protocol === "file:") return;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(D.published.url, {cache: "no-store", headers: {accept: "application/json"}, signal: ctl.signal});
    if (!r.ok) return;
    const j = await r.json();
    if (j && j.content && j.version) { applyContent(j.content); VERSION = j.version; }
  } catch (e) { /* the generated selection stays */ } finally { clearTimeout(timer); }
}
const LP = window.LP = {
  MODE, D, CAT, byKey, TIERS, TIER, ROLE, fmt, pct, esc, when, docName,
  get map() { return map; }, get live() { return LIVE; }, get version() { return VERSION; }, get preview() { return PREVIEW; },
  setVersion(v) { VERSION = v; }, setPreview(p) { PREVIEW = p; },
  score, basis, taskFit, taskBy, hotShare, picksOf, coverage, corePicks, roleLabel, substitutes, covText,
  applyContent, reindex, rebuild, refreshPath, renderMatrix, renderFacts, showFor, goTo, openPath, buildRoot, loadLive, openSubst,
  hooks: {},
};
async function boot() {
  if (MODE === "faculty" && window.LP_FACULTY) await window.LP_FACULTY.load(LP);
  else await loadPublished();
  loadCustom();
  init();
  if (MODE === "faculty" && window.LP_FACULTY) window.LP_FACULTY.mount(LP);
}

/* ---------- print edition: the same components, laid out page by page ---------- */
function staticMap(host, root, maxH) {
  host.style.height = "auto"; host.style.cursor = "default";
  const m = new MindMap(host, {interactive: false, vgap: 6, hgap: 54});
  m.setRoot(root);
  const width = host.clientWidth, b = m.box(m.vis, m.pos), pad = 22, k = Math.min(1, (width - pad * 2) / b.w, (maxH - pad * 2) / b.h);
  host.style.height = Math.ceil(b.h * k + pad * 2) + "px";
  m.k = k; m.tx = pad - b.x0 * k; m.ty = pad - b.y0 * k; m.apply(false);
  return m;
}
function printEdition() {
  document.body.classList.add("print");
  document.querySelector(".workspace").remove();
  document.querySelector(".onpage").remove();
  document.querySelector("#paths .lead").textContent = "The overview below shows every career area and its learning paths. Each of the following pages presents one path as a mind map of its tiers, with the relevance of each course to the path on a scale of 0 to 1, the evidence behind it, and the O*NET profile of the path's main occupations.";
  const sec = document.querySelector("#paths .container");
  const ov = document.createElement("div"); ov.className = "mm pmap"; sec.appendChild(ov);
  const root = buildRoot(); root.children.forEach(a => { a.open = true; a.children.forEach(p => { p.children = []; }); });
  staticMap(ov, root, 930);
  for (const p of D.paths) {
    const page = document.createElement("section"); page.className = "ppage"; sec.appendChild(page);
    const picks = picksOf(p), cov = coverage(p, picks);
    const occ = p.occupations.map(([o, n]) => `${esc(o)} (${fmt(n)})`).join(" · ");
    const rows = TIERS.flatMap(t => picks[t].map(([nm, role], i) => `<tr><td>${t === "0" ? "–" : t}</td><td class="l"><i class="slot s-${role}"></i> ${esc(nm)}</td><td class="l">${roleLabel(t, i, role, picks)}</td><td class="num">${score(p, nm).toFixed(2)}</td><td class="num">${taskFit(p, nm) == null ? "–" : taskFit(p, nm).toFixed(2)}</td><td class="l">${esc(basis(p, nm))}</td></tr>`)).join("");
    page.innerHTML = `<div class="phd"><div><span class="kicker">${esc(areaName[p.area])}</span><h3>${esc(p.name)}</h3><p><b>${fmt(p.postings)} job postings</b> across ${occ}.</p><p>${esc(p.why)}</p></div>
      <div class="metric"><span class="big num ${cov.pending ? "pending" : ""}">${cov.pending ? "Pending" : pct(cov.value)}</span><span class="lab">Skill coverage</span>${cov.pending ? "" : `<span class="bar"><i style="width:${(cov.value * 100).toFixed(1)}%"></i></span>`}</div></div>
      <div class="mm pmap"></div>
      <div class="pnotes">${p.weak ? `<div class="note weak"><b>Limited certification match.</b> No Tier 3 certification in the TEC folders closely matches this career.</div>` : ""}<div class="note gap"><b>Identified catalogue gap:</b> ${esc(p.gap)}</div></div>
      <h4 class="psub pcourses">${esc(p.name)} · courses, roles and evidence</h4>
      <table class="ptab"><thead><tr><th>Tier</th><th class="l">Course</th><th class="l">Role</th><th>Relevance</th><th>O*NET core-task fit</th><th class="l">Evidence</th></tr></thead><tbody>${rows}</tbody></table>`;
    const node = pathNode(p); node.open = true;
    node.children = node.children.filter(t => t.kind === "tier");
    node.children.forEach(t => { t.open = true; t.children.forEach(c => c.children = []); });
    staticMap(page.querySelector(".pmap"), node, 640);
  }
  renderMatrix();
  document.getElementById("faq").innerHTML = FAQ().map(([q, a]) => `<div class="pfaq"><h3>${esc(q)}</h3>${a}</div>`).join("");
}
if (window.PRINT) { renderFacts(); printEdition(); } else boot();
</script>
"""

ICONS = {
    "__I_CLOCK__": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    "__I_CURSOR__": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 7-6 2-2 6z"/></svg>',
    "__I_BRIEF__": '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12h18"/></svg>',
    "__I_SCREEN__": '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1"/><path d="M8 20h8M12 16v4"/></svg>',
    "__I_CERT__": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><circle cx="11" cy="13" r="3"/><path d="M9.5 15.5L9 20l2-1 2 1-.5-4.5"/></svg>',
}
SQUIGGLE = ('<svg viewBox="0 0 112 20" width="112" height="20" aria-hidden="true"><g stroke="#191919" stroke-width="1" fill="#191919">'
            '<path d="M4 6L10 14L22 10L40 11L62 13L86 4L108 14" fill="none"/>'
            '<circle cx="4" cy="6" r="2.2"/><circle cx="10" cy="14" r="2.2"/><circle cx="22" cy="10" r="2.2"/><circle cx="40" cy="11" r="2.2"/>'
            '<circle cx="62" cy="13" r="2.2"/><circle cx="86" cy="4" r="2.6"/><circle cx="108" cy="14" r="2.2"/></g></svg>')

PRINT_CSS = """<style>
@page { size: A4; margin: 10mm 9mm 11mm; }
body.print .top { position: static; }
body.print .top .container { min-height: 56px; }
body.print #faculty-entry { display: none; }
body.print section.band { padding-block: 24px; }
body.print .hero .container { padding-block: 26px 30px; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
body.print .net { max-width: 400px; }
body.print .head { gap: 12px; }
body.print .head h2 { font-size: 40px; }
body.print .journey { margin-top: 24px; }
body.print .tcards { margin-top: 16px; }
body.print .roles { margin-top: 20px; }
body.print #journey { break-after: page; }
body.print #paths { break-before: page; }
body.print .pmap { margin-top: 14px; border: 1px solid #1c3a33; break-inside: avoid; }
body.print .mm-b { padding: 5px 10px; font-size: 12.5px; line-height: 15px; }
body.print .mm-b .s { font-size: 10px; line-height: 12px; }
body.print .k-root .mm-b { font-size: 14px; padding: 8px 12px; }
body.print .mm-t { width: 18px; height: 18px; margin-left: 6px; }
body.print .ppage { break-before: page; display: grid; gap: 10px; padding-top: 4px; }
body.print .phd { display: grid; grid-template-columns: minmax(0, 1fr) 240px; gap: 24px; align-items: start; }
body.print .phd h3 { font-size: 30px; line-height: 1.15; letter-spacing: -.02em; margin: 6px 0 10px; }
body.print .phd p { font-size: 14px; line-height: 21px; margin-top: 6px; max-width: 780px; }
body.print .ptab { min-width: 0; width: 100%; font-size: 11.5px; border: 1px solid var(--line); }
body.print .ptab th { position: static; height: auto; font-size: 11px; padding: 6px; text-align: center; }
body.print .ptab td { padding: 2px 6px; text-align: center; line-height: 14px; font-size: 11px; }
body.print .ptab .l { text-align: left; }
body.print .ptab .slot { width: 10px; height: 10px; vertical-align: -1px; }
body.print .pnotes { display: grid; gap: 8px; }
body.print .otab { margin-top: 2px; }
body.print .psub { font: 700 13px/18px var(--font); margin: 6px 0 0; text-transform: uppercase; letter-spacing: .04em; color: var(--ink-2); }
/* each path is a two-page spread: the map and notes, then the course table */
body.print .pcourses { break-before: page; margin-top: 0; }
body.print .otab td { font-size: 10.5px; }
body.print .livebar { display: none; }
body.print .note { padding: 8px 12px; font-size: 12.5px; line-height: 18px; }
body.print #alloc { break-before: page; }
body.print .mx { overflow: visible; }
body.print table#mx { min-width: 0; font-size: 9.5px; }
body.print #mx thead th { position: static; height: 112px; }
body.print th.cn, body.print td.cn { position: static; max-width: 230px; }
body.print td.cell i { width: 11px; height: 11px; }
body.print #method { break-before: page; }
body.print .faq { display: grid; grid-template-columns: 1fr 1fr; gap: 22px 40px; margin-top: 28px; }
body.print .pfaq { break-inside: avoid; display: grid; gap: 8px; }
body.print .pfaq h3 { font-size: 18px; line-height: 23px; }
body.print .pfaq p, body.print .pfaq li { font-size: 13px; line-height: 19px; }
body.print .pfaq ul { margin: 0; padding-left: 18px; }
body.print .facts { margin-top: 20px; }
@media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
<script>window.PRINT = true;</script>
"""

page = HTML.replace("__DATA__", json.dumps(data, ensure_ascii=False)).replace("__NETWORK__", network_svg())
for k, v in ICONS.items():
    page = page.replace(k, v)
page = page.replace("__SQUIGGLE__", SQUIGGLE)
(OUT / "learning_paths.html").write_text(page)
HEAD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'


def document(fragment: str) -> str:
    """A complete HTML document: the fragment's leading title, meta, link and style elements go in <head>."""
    cut = fragment.index("</style>") + len("</style>")
    return HEAD + fragment[:cut] + "</head><body>" + fragment[cut:] + "</body></html>"


(OUT / "index.html").write_text(document(page))
# The dashboard serves the same page at /learning-paths (next.config.ts rewrite), where /api/learning-paths
# gives it live job counts. Written beside the dashboard's other static files.
PUBLIC = ROOT.parent / "public" / "learning-paths"
PUBLIC.mkdir(parents=True, exist_ok=True)
(PUBLIC / "index.html").write_text(document(page))
# The career-area appendix belongs to the report only: it is added to the print edition, never to the website.
from learning_paths_appendix import appendix_html  # noqa: E402
APPENDIX = appendix_html().replace("__SQUIGGLE__", SQUIGGLE)
print_page = page.replace("</main>", APPENDIX + "</main>", 1)
(OUT / "learning_paths_print.html").write_text(document(print_page.replace("<script>\nconst D =", PRINT_CSS + "<script>\nconst D =", 1)))
print("wrote", OUT / "index.html", (OUT / "index.html").stat().st_size // 1024, "KB")
# Faculty mode validates, scores and explains changes from the same data the page shows.
from learning_paths_server import write_server_data  # noqa: E402
write_server_data(data, OCC, EXTRA)
