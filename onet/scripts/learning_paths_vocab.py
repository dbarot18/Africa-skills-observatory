"""The demand vocabulary that course content is matched against.

The union of the 30 skills most requested by each learning path's postings
(board tags + ESCO skills, normalised as in skill_tree.py), less non-skills
(NOT_SKILLS) and extraction artefacts (ARTIFACTS). Terms whose posting meaning
differs from the everyday one carry a note, and the course extraction must
follow it: in these postings "communication" is the communications profession,
"networking" is computer networking, "finance" is organisational finance.

Writes output/learning_paths/vocab.json and vocab.md (the copy the extraction
agents read).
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
from learning_paths import SUBPATHS, in_path  # noqa: E402
from learning_paths_data import ARTIFACTS, NOT_SKILLS  # noqa: E402
from skill_tree import norm  # noqa: E402

OUT = ROOT / "output" / "learning_paths"
PER_PATH = 30

NOTES = {
    "communication": "In these postings this is the communications PROFESSION (PR, corporate or internal communications, 'Communication Officer' roles). Credit ONLY for teaching communications as a professional function (PR, media relations, corporate/internal comms, campaign messaging). Workplace or interpersonal communication, public speaking or presentation skills do NOT earn it.",
    "electronic communication": "Using email and digital messaging professionally. Credit for courses that teach professional email or messaging tools (e.g. Outlook email).",
    "finance": "Organisational finance: financial management, business budgeting, financial analysis, corporate finance. Personal or household finance (personal budgeting, saving, personal credit) does NOT earn it.",
    "accounting": "Bookkeeping, accounting principles, ledgers, financial statements.",
    "financial reporting": "Preparing or analysing financial statements and reports for an organisation.",
    "data analysis": "Analysing data to reach conclusions (spreadsheet analysis, pivot tables, pandas, statistical analysis). Data entry or simply storing data does NOT earn it.",
    "data analytics": "Applied analytics programmes or techniques (descriptive/predictive analytics) as a named subject.",
    "business intelligence": "BI practice: dashboards, reporting systems, BI tools.",
    "data visualization": "Building charts or dashboards to communicate data.",
    "leadership": "Leading people or teams. Credit for courses that teach leadership as a subject.",
    "cloud": "Cloud computing concepts or services.",
    "networking": "COMPUTER networking (TCP/IP, LAN/WAN, protocols). Professional or social networking does NOT earn it.",
    "network administration": "Configuring and administering computer networks.",
    "systems administration": "Administering servers, operating systems, users and services.",
    "customer service": "Serving and supporting customers or clients.",
    "business development": "Growing a business through sales, partnerships or new markets.",
    "stakeholder management": "Identifying stakeholders and managing their interests and expectations.",
    "project management": "Planning, scheduling, executing and closing projects.",
    "process improvement": "Improving business processes (process mapping, lean, six sigma).",
    "performance management": "Managing employee performance (goals, appraisal, feedback) in an HR or management sense. Personal goal setting does NOT earn it.",
    "talent management": "Attracting, developing and retaining employees (HR).",
    "employee relations": "Managing the employer-employee relationship (HR).",
    "strategic planning": "Organisational strategy formulation and planning.",
    "regulatory compliance": "Complying with laws and regulations in an organisation.",
    "data protection": "Protecting personal or organisational data, privacy regulation, data security practice.",
    "cybersecurity": "Protecting systems and information from cyber threats.",
    "artificial intelligence": "AI concepts and applications.",
    "generative ai": "Generative AI tools and techniques (text/image generation, prompting).",
    "chatgpt": "Using ChatGPT specifically.",
    "machine learning": "Building or applying machine-learning models.",
    "software testing": "Testing software (test cases, unit tests, QA).",
    "version control": "Version control systems and practice (e.g. Git).",
    "design thinking": "The design-thinking method (empathise, define, ideate, prototype, test).",
    "ui/ux design": "User-interface and user-experience design.",
    "graphic design": "Visual/graphic design practice.",
    "content writing": "Writing web or marketing content.",
    "copywriting": "Persuasive marketing copy.",
    "seo": "Search engine optimisation.",
    "digital marketing": "Marketing through digital channels.",
    "microsoft excel": "Using Microsoft Excel.",
    "statistics": "Statistical concepts and methods.",
    "computer science": "Computer science as a discipline (algorithms, computing theory).",
    "accessibility": "Digital accessibility (e.g. WCAG) for products or content.",
    "database": "Databases as a subject (relational databases, querying, design).",
    "sql": "Writing SQL queries.",
    "python": "Programming in Python.",
    "help desk": "IT help desk / technical support practice.",
    "agile": "Agile delivery methods.",
    "scrum": "The Scrum framework.",
    "kanban": "The Kanban method.",
    "user stories": "Writing user stories.",
    "requirements gathering": "Eliciting and documenting requirements.",
    "acceptance criteria": "Writing acceptance criteria.",
    "program management": "Managing a programme of related projects.",
    "vendor management": "Managing suppliers or vendors.",
    "lead generation": "Generating sales leads.",
    "customer retention": "Keeping existing customers.",
    "pipeline management": "Managing a sales pipeline.",
}


def main() -> None:
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    sk = {}
    for r in posts:
        raw = [x for x in re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]
        sk[r["id"]] = {norm(x) for x in raw if norm(x)}
    total = Counter(s for v in sk.values() for s in v)
    union: dict[str, list[str]] = {}
    for sp in SUBPATHS:
        mem = [r["id"] for r in posts if in_path(sp, assign.get(r["id"]), r["title"])]
        c = Counter(s for i in mem for s in sk[i])
        # The cut is taken before artefacts are removed: this is the vocabulary the
        # course extraction was run against, so it must be reproduced exactly.
        top = [s for s, _ in c.most_common(80) if s not in NOT_SKILLS][:PER_PATH]
        for s in top:
            if s not in ARTIFACTS:
                union.setdefault(s, []).append(sp["name"])
    vocab = [{"skill": s, "postings": total[s], "note": NOTES.get(s, ""), "paths": union[s]}
             for s in sorted(union, key=lambda s: -total[s])]
    json.dump(vocab, open(OUT / "vocab.json", "w"), indent=1)
    with open(OUT / "vocab.md", "w") as f:
        f.write("# Demand-side skill vocabulary (from job postings)\n\nUse the exact term in the first column. "
                "Notes define ambiguous terms; follow them strictly.\n\n| term | postings | note |\n|---|---|---|\n")
        for v in vocab:
            f.write(f"| {v['skill']} | {v['postings']} | {v['note']} |\n")
    print(len(vocab), "terms")


if __name__ == "__main__":
    main()
