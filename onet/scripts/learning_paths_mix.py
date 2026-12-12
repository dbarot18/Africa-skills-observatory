"""Mix-and-match learning paths from the TEC course folders (30 Nov 2026 rules).

The catalogue is exactly the courses in ~/Downloads/Tier 1/2/3 Courses, at the
folders' tiers: 19 Tier 1 courses, 19 Tier 2 courses, 14 Tier 3 certificates
and 6 standalone Tier 3 courses. Each path fills TEC's tier slots from it,
ranked by relevance to that path's own job postings, and every course in the
folders appears in at least one path.

Relevance of a course to a path, 0-1, the highest of the course's evidence:
  posting   share of the path's postings that name a skill the course teaches
  unstated  share of the path's postings whose O*NET occupation lists the tool
            as In Demand (x0.8: expected, not stated)
  rating    O*NET importance of a skill, knowledge area or ability, posting-
            weighted over the path's occupations, rescaled (importance - 2.5) / 2
  task      O*NET core-task fit: how directly the course prepares for the core
            tasks of the path's occupations, weighted by task importance and by
            each occupation's share of the postings (learning_paths_tasks.py)
  outside   career readiness, which postings cannot measure: a fixed
            EMPLOYABILITY weight (a program decision)
  none      0
O*NET's Hot Technology flag (frequently named across all employer postings) is
reported separately as a trending indicator, not folded into relevance: Office
tools are hot for nearly every occupation and would flatten the paths.

Slots per path:
  Start here   Your Guide to AYCE Digital (orientation; every path)
  Tier 1       3 career-specific + 3 foundation
  Tier 2       5 career-specific + 4 foundation + 3 employability (CV, interviews,
               job search); the other career-readiness courses are listed as
               optional on every path. One Excel course only (Intermediate).
  Tier 3       the most relevant certificate, an alternative when it is itself
               relevant (>= MIN_CAREER), the most relevant standalone Tier 3
               course when relevant, and the AI in Business Certificate as the
               trending pick (AI is requested in the postings of every path).
  Coverage     any course no path picked is added, as an elective, to the path
               where it is most distinctive (highest relevance above its mean).
Evidence = the Decisions API mapping (output/after/posting_assignments.csv).
Writes output/learning_paths/mix.json for the page.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from learning_paths import AREAS, SUBPATHS, in_path  # noqa: E402
from learning_paths_data import NOT_SKILLS  # noqa: E402
from onet_layer import load_occupations  # noqa: E402
from skill_tree import norm  # noqa: E402

OUT = ROOT / "output" / "learning_paths"
RAW = ROOT / "data" / "raw" / "db_31_0_csv"
SLOTS = {1: 6, 2: 12, 3: 2}
QUOTA = {1: {"career": 3, "foundation": 3}, 2: {"career": 5, "foundation": 4, "employability": 3}}
ORIENTATION = "Your Guide to AYCE Digital"
EMPLOY_ORDER = ["How to Write Your CV/Resume", "Interviewing Skills", "Finding a Job"]
READINESS = ["How to Write a Cover Letter", "Professional Networking", "Building a Professional Digital Profile",
             "Leveraging your Digital Professional Network"]
TRENDING = "AI in Business Certificate"
AI_SKILLS = ["ai", "artificial intelligence", "generative ai"]   # the same terms as the AI in Business Certificate's posting evidence
AI_TOOLS = re.compile(r"chatgpt|tensorflow|pytorch|scikit|artificial intelligence", re.I)
MIN_CAREER = 0.15          # every relevance-based pick (career, foundation, Tier 3 alternative and course) must reach this
EXCEL = {"Excel: Intermediate", "Computer Applications and Information Technology"}   # one Excel course per path (CIS 105 is mostly Excel)
# A standalone Tier 3 course is a full university course, so it is recommended only where it is clearly
# distinctive: relevance >= WEAK_CERT and at least T3_LIFT above its average over all paths. Measured on the
# 30 Nov data, distinctive fits sit +0.23 to +0.61 above the mean and incidental ones +0.15 or less.
T3_LIFT = 0.20
JZ_ENTRY = 3.5             # paths whose roles average below Job Zone 3.5 take entry-level programmes first on equal relevance
WEAK_CERT = 0.25           # a top certificate below this = no good fit in the catalogue
EMPLOYABILITY = 0.35
UNSTATED_DISCOUNT = 0.8

P = lambda *k: ("posting", list(k))
U = lambda *k: ("unstated", list(k))
R = lambda *k: ("rating", list(k))
O = ("outside", [])


def C(tier, name, *ev, units, desc, kind="course", dur=None, level=None, tools=()):
    return dict(tier=tier, name=name, evidence=list(ev), units=units, desc=desc, kind=kind, duration=dur, level=level,
                tools=list(tools) or [k for e in ev if e[0] == "unstated" for k in e[1]])


CATALOG = [
    # ---- Tier 1: the 19 course plans in "Tier 1 Courses/Tier 1 Course Plans"
    C(1, ORIENTATION, units=["AYCE100"], kind="orientation", dur="2–3 hours",
      desc="How AYCE Digital works, its three tiers, and a personal learning plan"),
    C(1, "AI Essentials", P("ai", "artificial intelligence", "machine learning", "generative ai"), units=["DS101"], dur="90 minutes",
      desc="What AI is and how to use it responsibly at work"),
    C(1, "Basic Python Workshop", P("python"), units=["PS520"], dur="~10 hours", desc="First steps in Python programming"),
    C(1, "Collaboration Toolkit", R("Coordination"), units=["PS202"], dur="1 hour", desc="Working with others on shared tasks"),
    C(1, "Creativity: From Spark to Seed", R("Originality", "Fluency of Ideas"), units=["TL305"],
      desc="Creative thinking techniques for generating and developing ideas"),
    C(1, "Effective Workplace Communication", R("Speaking", "Writing"), units=["CO301"], dur="1 hour",
      desc="Clear professional writing and speaking"),
    C(1, "How Business Works: Understanding Your Role", P("business development", "finance"), units=["BUS101"],
      desc="How businesses work and make money, and your role in them"),
    C(1, "Introduction to Business Models", P("business development"), units=["ENTR101"], dur="2 hours 15 minutes",
      desc="How businesses create, deliver and capture value"),
    C(1, "How to Evaluate Resources", R("Reading Comprehension"), units=["CE102"],
      desc="Judging whether information and sources are reliable"),
    C(1, "Keeping Yourself Safe Online", P("cybersecurity", "data protection"), units=["CE106"], dur="1 hour",
      desc="Passwords, scams, privacy and safe browsing"),
    C(1, "Microsoft Outlook Essentials", U("Microsoft Outlook"), units=["DLS101"], desc="Professional email and calendar"),
    C(1, "Presenting with PowerPoint", U("Microsoft PowerPoint"), units=["DLS105"], desc="Building and delivering slide presentations"),
    C(1, "Public Speaking", R("Speaking"), units=["PS301"], desc="Speaking with confidence to groups"),
    C(1, "SEO Content Writing", P("seo", "content writing", "copywriting"), units=["PS310"], desc="Writing web content that ranks in search"),
    C(1, "SMART Goals", R("Time Management"), units=["CP202"], desc="Setting specific, measurable and achievable goals"),
    C(1, "Set Goals to Manage Your Time", R("Time Management"), units=["CE104"], dur="2 hours", desc="Planning and prioritising your time"),
    C(1, "Strategic Thinking: Problem Solving", R("Complex Problem Solving"), units=["CE200"], dur="1 hour",
      desc="Structured approaches to workplace problems"),
    C(1, "Video Conferencing with Microsoft Teams", U("Microsoft Teams", "Zoom"), units=["DLS102"], desc="Running and joining online meetings"),
    C(1, "Writing Well using Microsoft Word", U("Microsoft Word", "Microsoft Office software"), units=["DLS104"],
      desc="Professional documents in Word"),
    # ---- Tier 2: the 18 course plans in "Tier 2 Courses/Tier 2 Course Plans" and Baobab's Design Thinking course
    C(2, "Achiever Capabilities: Employable Soft Skills", R("Active Learning", "Monitoring"), units=["PS203"],
      desc="Professional habits employers expect"),
    C(2, "Building a Professional Digital Profile", O, units=["PS-BPD"], kind="readiness", dur="1 hour",
      desc="A professional profile on LinkedIn, Baobab and other platforms"),
    C(2, "Critical Thinking", R("Critical Thinking"), units=["CE201"], desc="Reasoning, judging evidence and arguments"),
    C(2, "Excel: Intermediate", P("data analysis"), U("Microsoft Excel"), units=["PS401"],
      desc="Lookups, charts, data cleaning and analysis: the intermediate level of the Excel course"),
    C(2, "Finding a Job", O, units=["PS091"], kind="readiness", dur="2 hours", desc="Job search strategies and platforms"),
    C(2, "Foundational Skills for Excelling as a Leader", P("leadership", "stakeholder management"), R("Management of Personnel Resources"),
      units=["LDR201"], desc="Leading people and teams"),
    C(2, "Foundations of Project Management", P("project management", "agile", "scrum"), units=["PS510"],
      desc="Planning, scheduling and running projects"),
    C(2, "Fundamentals of Business Analysis", P("requirements gathering", "process improvement", "user stories", "acceptance criteria"),
      units=["OPS102"], dur="15 hours", desc="The business analyst's role: requirements, processes and stakeholders"),
    C(2, "Fundamentals of Digital Enterprises", P("ecommerce", "e commerce systems", "digital marketing"), units=["PS501"],
      desc="How digital businesses and online channels work"),
    C(2, "How to Write Your CV/Resume", O, units=["PS100"], kind="readiness", dur="1 hour", desc="Presenting skills and experience"),
    C(2, "How to Write a Cover Letter", O, units=["PS101"], kind="readiness", desc="Writing job applications"),
    C(2, "Intermediate Python for Data Analysis", P("python", "data analysis", "data science"), units=["PS521"],
      desc="Python with Pandas for analysing data"),
    C(2, "Interviewing Skills", O, units=["PS104"], kind="readiness", dur="2 hours", desc="Preparing for and handling interviews"),
    C(2, "Leveraging your Digital Professional Network", O, units=["PS205"], kind="readiness",
      desc="Engaging your network to find opportunities"),
    C(2, "Powerful Presentations", U("Microsoft PowerPoint"), R("Speaking"), units=["PS302"], dur="1 hour", desc="Persuasive presentations"),
    C(2, "Professional Networking", O, units=["PS201"], kind="readiness", desc="Building professional relationships"),
    C(2, "Situational Adaptability", R("Judgment and Decision Making"), units=["SA100"], desc="Flexible leadership and judgement"),
    C(2, "Teamwork and Conflict Resolution in the Workplace", R("Coordination", "Social Perceptiveness"), units=["CO302"],
      desc="Working in teams and handling disagreement"),
    C(2, "Design Thinking", P("ui/ux design", "design thinking", "user research"), units=["DT"], desc="Human-centred design and prototyping"),
    # ---- Tier 3 certificates: the one-pagers and the Certificate ABOUT pages
    C(3, "AI in Business Certificate", P("ai", "artificial intelligence", "generative ai"), units=["T3-AI"], kind="certificate",
      dur="15 weeks", level="intermediate", desc="AI in business, programming for AI and data analytics, machine learning in business"),
    C(3, "ASU Salesforce Developer Academy", P("salesforce", "crm"), units=["T3-SF"], tools=["Salesforce software"], kind="certificate",
      dur="15 weeks", level="entry", desc="Salesforce administration and app development"),
    C(3, "AWS Cloud Computing Certificate", P("cloud", "aws"), units=["T3-AWS"], kind="certificate", dur="15 weeks",
      level="intermediate", desc="Cloud foundations, architecture and analytics on AWS"),
    C(3, "AWS Certified Cloud Practitioner", P("cloud", "aws"), units=["T3-CP"], kind="certificate", dur="2–3 weeks",
      level="entry", desc="Self-paced AWS essentials and the Cloud Practitioner exam"),
    C(3, "AWS Solutions Architect", P("aws", "infrastructure as code", "microservices"), units=["T3-SA"], kind="certificate",
      dur="3–4 weeks", level="intermediate", desc="Designing and deploying AWS cloud architectures"),
    C(3, "AWS Machine Learning", P("machine learning"), units=["T3-ML"], kind="certificate", level=None,
      desc="Title only: the program has not yet published this certificate's content"),
    C(3, "Full Stack Developer (AZNextFSD)", P("sql", "javascript", "java", "react", "css", "html", "spring"), units=["T3-FSD"],
      kind="certificate", dur="10–13 weeks", level="intermediate", desc="HTML/CSS, JavaScript, Java, SQL, Node.js and Spring Boot"),
    C(3, "Business Intelligence Certificate", P("data analysis", "power bi", "tableau", "business intelligence", "sql"), units=["T3-BA"],
      kind="certificate", dur="10 weeks", level="intermediate", desc="Enterprise data analytics and business data visualization"),
    C(3, "Google IT Support Certificate", P("network administration", "linux", "networking", "systems administration", "help desk"),
      units=["T3-GIT"], kind="certificate", dur="6–8 weeks", level="entry", desc="IT support, networking, operating systems and security"),
    C(3, "IIBA Entry Certificate in Business Analysis (ECBA)", P("stakeholder management", "requirements gathering", "user stories"),
      units=["T3-IIBA"], kind="certificate", dur="2–3 weeks", level="entry", desc="Business analysis and preparation for the ECBA exam"),
    C(3, "Python Packages for Business Analytics", P("python", "data science", "machine learning"), units=["T3-PY"], kind="certificate",
      dur="2–3 weeks", level="intermediate", desc="Advanced Python packages for visualising, preparing and modelling data"),
    C(3, "ServiceNow: Certified System Administrator", P("itil"), U("ServiceNow"), units=["T3-SN"], kind="certificate",
      dur="3–4 weeks", level="entry", desc="ServiceNow administration, ITSM and the CSA exam"),
    C(3, "ServiceNow: Certified Application Developer", U("ServiceNow"), units=["T3-SNCAD"], kind="certificate", dur="3–4 weeks",
      level="advanced", desc="ServiceNow application development, scripting and the CAD exam"),
    C(3, "Workday Pro Platform Administrator", P("workday", "hris"), U("Workday software"), units=["T3-WD"], kind="certificate",
      dur="2 weeks (30 hours)", level="entry", desc="Workday platform administration and certification"),
    # ---- Tier 3 standalone courses ("Tier 3 Course Plans" not part of any certificate)
    C(3, "Computer Applications and Information Technology", P("microsoft excel", "sql", "database"), U("Microsoft Excel", "Microsoft Office software"),
      units=["CIS105"], kind="t3course", desc="Excel, databases and SQL, and generative AI for business (CIS 105)"),
    C(3, "Business Data Visualization (CIS 310)", P("data visualization", "tableau", "power bi"), units=["CIS310"], kind="t3course",
      dur="7 modules", desc="Visual communication with data in Excel and Tableau"),
    C(3, "Macroeconomics Principles", R("Economics and Accounting"), units=["ECN211"], kind="t3course", dur="7 modules",
      desc="Measuring the economy, money, banking, growth and policy (ECN 211)"),
    C(3, "ASU Financial Literacy", P("finance"), R("Economics and Accounting"), units=["FIN123"], kind="t3course", dur="17 modules",
      desc="Budgeting, taxes, credit, saving, investing and insurance (FIN 123)"),
    C(3, "Personal Finance", P("finance"), units=["FIN294"], kind="t3course", dur="14 modules",
      desc="Financial planning, investments, credit, insurance and retirement (FIN 294)"),
    C(3, "Descriptive and Predictive Supply Chain Analytics", P("statistics", "predictive modeling", "data analytics"),
      units=["SCM516"], kind="t3course", dur="5 weeks",
      desc="Statistics, regression and forecasting for supply-chain decisions (SCM 516)"),
]
NAMES = [c["name"] for c in CATALOG]
assert len(NAMES) == len(set(NAMES)), "duplicate course names"
KIND = {c["name"]: c["kind"] for c in CATALOG}
TIER = {c["name"]: c["tier"] for c in CATALOG}


def load_abilities() -> dict[str, dict[str, float]]:
    out: dict[str, dict[str, float]] = {}
    for r in csv.DictReader(open(RAW / "abilities.csv")):
        if r["Scale ID"] == "IM" and r.get("Recommend Suppress", "N") != "Y":
            out.setdefault(r["O*NET-SOC Code"], {})[r["Element Name"]] = float(r["Data Value"])
    return out


def load_context() -> dict:
    """Everything relevance is computed from: O*NET 31.0, the Decisions API mapping and the postings' skills."""
    occ = load_occupations()
    abil = load_abilities()

    def rating(code: str) -> dict[str, float]:
        o = occ[code]
        return {**abil.get(code, {}), **o.knowledge, **o.skills}

    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    skillsets = {}
    for r in posts:
        raw = [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]
        skillsets[r["id"]] = {norm(x) for x in raw if norm(x)}
    task = json.load(open(OUT / "task_fit.json"))["paths"]          # learning_paths_tasks.py
    known = {k for c in CATALOG for kind, keys in c["evidence"] if kind == "rating" for k in keys}
    vocab = {k for code in occ for k in rating(code)}
    missing = known - vocab
    assert not missing, f"rating keys O*NET does not have: {missing}"
    return {"occ": occ, "rating": rating, "assign": assign, "posts": posts, "skillsets": skillsets, "task": task, "vocab": vocab}


def members(ctx: dict, sp: dict) -> list[tuple[str, str]]:
    """The path's postings in the analysis snapshot, as (posting id, O*NET code)."""
    assign = ctx["assign"]
    return [(r["id"], assign[r["id"]]) for r in ctx["posts"] if in_path(sp, assign.get(r["id"]), r["title"])]


def most_common(counter: Counter, k: int) -> list[tuple[str, int]]:
    """Counter.most_common with ties broken by name: equal counts otherwise come out in set-iteration order,
    which changes with every run's hash seed."""
    return sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))[:k]


def relevance(ctx: dict, mem: list, occs: Counter, course: dict, tf: dict | None) -> tuple[float, str]:
    """A course's relevance to a path, 0-1: the highest of its evidence (see the module docstring)."""
    occ, rating, skillsets, n = ctx["occ"], ctx["rating"], ctx["skillsets"], len(mem)
    best, basis = 0.0, "No supporting evidence in job postings or O*NET"
    for kind, keys in course["evidence"] or [("none", [])]:
        if kind == "posting":
            v = sum(1 for i, _c in mem if skillsets[i] & set(keys)) / n
            b = f"Requested in {v:.0%} of postings for this path ({', '.join(keys[:3])})"
        elif kind == "unstated":
            hit = sum(cnt for code, cnt in occs.items()
                      if any(ex in keys and d for ex, (_e, _h, d) in occ[code].software.items()))
            v = UNSTATED_DISCOUNT * hit / n
            b = f"O*NET lists {keys[0].replace(' software', '')} as in demand for {hit / n:.0%} of these roles; seldom stated in postings"
        elif kind == "rating":
            vals = []
            for k in keys:
                num = sum(rating(code).get(k, 0) * cnt for code, cnt in occs.items() if k in rating(code))
                den = sum(cnt for code, cnt in occs.items() if k in rating(code))
                vals.append(num / den if den else 0)
            imp = max(vals)
            v = min(1.0, max(0.0, (imp - 2.5) / 2))
            b = f"O*NET importance rating for {keys[vals.index(imp)]}: {imp:.1f} of 5"
        elif kind == "outside":
            v, b = EMPLOYABILITY, "Career-readiness course; included by program design (not observable in postings)"
        else:
            v, b = 0.0, "No supporting evidence in job postings or O*NET"
        if v > best:
            best, basis = v, b
    if tf is not None and tf["fit"] > best:
        top = max(tf["by_occupation"], key=lambda o: o["weight"])
        best, basis = tf["fit"], (f"O*NET core tasks: prepares for the core work of these roles at {tf['fit']:.2f} "
                                  f"(importance-weighted; {top['title']}: {top['fit']:.2f})")
    if course["kind"] == "orientation":
        best, basis = 1.0, "Orientation for every learner: how AYCE Digital works (program design)"
    return round(best, 3), basis


def score_course(ctx: dict, mem: list, occs: Counter, course: dict, tf: dict | None) -> dict:
    """One course on one path, in mix.json's form."""
    occ, n = ctx["occ"], len(mem)
    tools = course["tools"]
    hot = None
    if tools:
        hit = sum(cnt for code, cnt in occs.items() if any(t in occ[code].software and occ[code].software[t][1] for t in tools))
        hot = round(hit / n, 3)
    v, b = relevance(ctx, mem, occs, course, tf)
    return {"score": v, "basis": b, "hot": hot,
            "task": None if tf is None else round(tf["fit"], 3),
            "task_by": None if tf is None else [[o["title"], o["weight"], o["fit"]] for o in tf["by_occupation"][:3]]}


def score_path(ctx: dict, sp: dict, mem: list, catalog: list = CATALOG, task: dict | None = None) -> dict:
    """A path's postings profile and every course's relevance to it. `task` maps course name -> core-task fit
    (learning_paths_tasks.py); by default the pipeline's task_fit.json for this path."""
    occ, skillsets, n = ctx["occ"], ctx["skillsets"], len(mem)
    task = ctx["task"][sp["key"]]["courses"] if task is None else task
    occs = Counter(c for _i, c in mem)
    sk = Counter(s for i, _c in mem for s in skillsets[i])
    top = [(s, c / n) for s, c in most_common(sk, 60) if s not in NOT_SKILLS][:20]
    jz = Counter(occ[c].job_zone for c, k in occs.items() for _ in range(k) if occ[c].job_zone)
    jz_mean = sum(z * k for z, k in jz.items()) / max(1, sum(jz.values()))
    scores = {c["name"]: score_course(ctx, mem, occs, c, task.get(c["name"])) for c in catalog}
    ai_post = round(sum(1 for i, _c in mem if skillsets[i] & set(AI_SKILLS)) / n, 3)
    ai_hot = round(sum(cnt for code, cnt in occs.items() if any(AI_TOOLS.search(t) and h for t, (_e, h, _d) in occ[code].software.items())) / n, 3)
    return dict(key=sp["key"], area=sp["area"], name=sp["name"], postings=n,
                occupations=[(occ[c].title, v) for c, v in occs.most_common(5)],
                occupation_codes=[(c, v) for c, v in occs.most_common()],
                top_skills=[(s, round(v, 3)) for s, v in top], scores=scores,
                job_zone={"mean": round(jz_mean, 2), "distribution": {str(z): k for z, k in sorted(jz.items())}},
                trending={"ai_postings": ai_post, "ai_hot_tools": ai_hot},
                why=sp.get("why", ""), gap=sp.get("gap", ""))


def course_means(paths: list, names: list = NAMES) -> dict[str, float]:
    return {c: sum(p["scores"][c]["score"] for p in paths) / len(paths) for c in names}


def pick_path(p: dict, mean: dict, catalog: list = CATALOG) -> None:
    """Fill the path's tier slots (the module docstring's rules); sets p["picks"] and p["weak_certificate"]."""
    names = [c["name"] for c in catalog]
    tier_of = {c["name"]: c["tier"] for c in catalog}
    kind_of = {c["name"]: c["kind"] for c in catalog}
    lvl = {c["name"]: c["level"] for c in catalog}
    sc = lambda c: p["scores"][c]["score"]
    lift = lambda c: round(sc(c) - mean[c], 3)
    picks = {"0": [{"name": ORIENTATION, "role": "orientation", "lift": 0.0}]}
    for tier in (1, 2):
        pool = [c for c in names if tier_of[c] == tier and kind_of[c] == "course"]
        chosen = []
        if "employability" in QUOTA[tier]:
            chosen += [(c, "employability") for c in EMPLOY_ORDER[:QUOTA[tier]["employability"]]]
        taken = {c for c, _r in chosen}
        career = sorted((c for c in pool if c not in taken and sc(c) >= MIN_CAREER), key=lambda c: (-(sc(c) - mean[c]), c))[:QUOTA[tier]["career"]]
        chosen = [(c, "career") for c in career] + chosen
        taken |= set(career)
        found = sorted((c for c in pool if c not in taken and sc(c) >= MIN_CAREER), key=lambda c: (-sc(c), c))
        chosen[len(career):len(career)] = [(c, "foundation") for c in found[:QUOTA[tier]["foundation"]]]
        if tier == 2:
            chosen += [(c, "readiness") for c in READINESS]
        picks[str(tier)] = [{"name": c, "role": r, "lift": lift(c)} for c, r in chosen]
    # Tier 3: certificates ranked by relevance; equal scores go to the programme whose level fits the
    # path's O*NET Job Zone (entry-level programmes for Job Zone 3 or below, the longer ones above).
    entry_first = p["job_zone"]["mean"] < JZ_ENTRY
    fit = lambda c: 0 if (lvl[c] == "entry") == entry_first else 1
    certs = sorted((c for c in names if kind_of[c] == "certificate"), key=lambda c: (-sc(c), fit(c), c))
    chosen3 = [(certs[0], "certificate")] + [(c, "certificate") for c in certs[1:SLOTS[3]] if sc(c) >= MIN_CAREER]
    has_excel = any(x["name"] in EXCEL for t in ("1", "2") for x in picks[t])
    t3c = sorted((c for c in names if kind_of[c] == "t3course" and sc(c) >= WEAK_CERT and sc(c) - mean[c] >= T3_LIFT
                  and not (has_excel and c in EXCEL)), key=lambda c: (-(sc(c) - mean[c]), c))
    if t3c:
        chosen3.append((t3c[0], "course"))
    if TRENDING not in {c for c, _r in chosen3}:
        chosen3.append((TRENDING, "trending"))
    picks["3"] = [{"name": c, "role": r, "lift": lift(c)} for c, r in chosen3]
    p["picks"] = picks
    p["weak_certificate"] = sc(certs[0]) < WEAK_CERT


def place_electives(paths: list, mean: dict) -> list[tuple[str, str, float]]:
    """Coverage: every course in the folders appears in at least one path. A course that no path picked goes, as an
    elective, to the path where it is most distinctive (relevance above its mean, then relevance)."""
    lift = lambda p, c: round(p["scores"][c]["score"] - mean[c], 3)
    used = Counter(x["name"] for p in paths for t in p["picks"].values() for x in t)
    added = []
    for c in NAMES:
        if used[c]:
            continue
        ok = [p for p in paths if not (c in EXCEL and any(x["name"] in EXCEL for t in p["picks"].values() for x in t))] or paths
        # spread the electives: a path that already received one is used only if no other path is left
        fresh = [p for p in ok if p["name"] not in {pn for _c, pn, _s in added}] or ok
        best = max(fresh, key=lambda p: (lift(p, c), p["scores"][c]["score"], -paths.index(p)))
        tier = str(TIER[c])
        best["picks"][tier].append({"name": c, "role": "elective", "lift": lift(best, c)})
        used[c] += 1
        added.append((c, best["name"], best["scores"][c]["score"]))
    assert all(used[c] for c in NAMES)
    return added


def main() -> None:
    ctx = load_context()
    paths = [score_path(ctx, sp, members(ctx, sp)) for sp in SUBPATHS]
    mean = course_means(paths)
    for p in paths:
        pick_path(p, mean)
    added = place_electives(paths, mean)
    used = Counter(x["name"] for p in paths for t in p["picks"].values() for x in t)

    units = json.load(open(OUT / "course_data.json"))["units"]
    have = {u["id"] for u in units}
    for c in CATALOG:
        assert all(u in have for u in c["units"]), f"no course data for {c['name']}: {c['units']}"
    teaches = {c["name"]: sorted({k for kind, keys in c["evidence"] if kind == "posting" for k in keys}) for c in CATALOG}
    out = {"postings": len(ctx["posts"]), "slots": SLOTS, "employability": EMPLOYABILITY,
           "rules": {"orientation": ORIENTATION, "employability": EMPLOY_ORDER, "readiness": READINESS, "trending": TRENDING,
                     "min_career": MIN_CAREER, "weak_certificate": WEAK_CERT, "coverage": [{"course": c, "path": pn, "score": s} for c, pn, s in added]},
           "areas": [{"key": k, "name": n} for k, n in AREAS],
           "catalog": [{"tier": c["tier"], "name": c["name"], "desc": c["desc"], "kind": c["kind"], "units": c["units"],
                        "duration": c["duration"], "level": c["level"], "tools": c["tools"],
                        "basis_kind": (c["evidence"][0][0] if c["evidence"] else ("orientation" if c["kind"] == "orientation" else "none")),
                        "teaches": teaches[c["name"]]} for c in CATALOG],
           "paths": paths}
    json.dump(out, open(OUT / "mix.json", "w"), indent=1)
    for p in paths:
        print(f"\n{p['name']} ({p['postings']}) JZ {p['job_zone']['mean']}{'  WEAK CERT' if p['weak_certificate'] else ''}")
        for t in ("1", "2", "3"):
            print(f"  T{t}:", " | ".join(f"{x['name']} [{x['role'][:4]}] {p['scores'][x['name']]['score']:.2f}" for x in p["picks"][t] if x["role"] != "readiness"))
    print("\ncoverage electives:", added)
    print("courses:", len(NAMES), dict(Counter(KIND.values())), "| every course in a path:", all(used[c] for c in NAMES))


if __name__ == "__main__":
    main()
