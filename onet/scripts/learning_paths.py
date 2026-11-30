"""LEARNING_PATHS.pdf — TEC Tier 1–3 courses arranged into learning paths by
measured demand in African job postings.

Evidence = the Decisions API (gpt-6-luna) mapping of 10,512 postings to O*NET
(output/after/), the skill tree (output/skill_tree/tree.csv) and the per-path
skill counts (output/learning_paths/paths.json, from learning_paths_data.py).
No database is read. Course list and required core = Course Content/
TEC_Courses_Workplan.xlsx (sheets "Courses List" and "Required"), as of the copy
in the repository.

Every course gets one evidence grade, by a fixed rule (GRADE), never by hand:
  posting   the skills it teaches, as stated in postings: ≥ 700 good, 150–699 moderate, < 150 weak
  unstated  a tool O*NET flags In Demand for the mapped occupations but postings rarely state:
            expected in ≥ 3,000 postings = good
  rating    a skill titles cannot carry, graded by its O*NET importance over this demand:
            ≥ 3.5 good, 3.0–3.49 moderate, < 3.0 weak
  outside   job-search skills, which postings cannot measure: not graded
  none      nothing in the postings or O*NET supports it: weak
"""
from __future__ import annotations

import csv
import json
import sys
import textwrap
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

matplotlib.use("Agg")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_report as br  # noqa: E402

OUT = ROOT / "output" / "learning_paths"
OUT.mkdir(parents=True, exist_ok=True)
PD = json.load(open(OUT / "paths.json"))
TREE = {r["skill"]: int(r["postings"]) for r in csv.DictReader(open(ROOT / "output" / "skill_tree" / "tree.csv"))}
ONET = {r["onet_skill"]: float(r["mean_us_importance_over_demand"])
        for r in csv.DictReader(open(ROOT / "output" / "after" / "onet_skills_vs_deployed_esco.csv"))}
GAP = {r["technology"]: (int(r["expected_postings"]), int(r["observed_postings"]))
       for r in csv.DictReader(open(ROOT / "output" / "after" / "in_demand_technology_gap.csv"))}
F, CM = br.F, br.CM
N = F["postings"]

INK, INK2, MUTED, GRID = "#0b0b0b", "#52514e", "#898781", "#e1e0d9"
GOOD, MOD, WEAK, NA = "#2e8540", "#d99a00", "#c4402f", "#9a9893"
TIER_Y = "#fcc72c"
PATH_C = {"creative": "#c2410c", "engineering": "#6b7280", "public": "#0f766e", "software": "#2a78d6", "cloud_it": "#1baf9a", "data": "#7b4fb8", "sales": "#eb6834", "business": "#3f5a8a",
          "hr_admin": "#b8578a"}
plt.rcParams.update({"font.family": "DejaVu Sans"})

# ── the catalogue, with each course's evidence ──────────────────────────────
# (tier, course, required?, kind, keys, why). keys: skill-tree leaves (posting),
# O*NET technologies (unstated) or O*NET skills (rating).
COURSES = [
    (1, "AI Essentials", True, "posting", ["ai", "artificial intelligence", "machine learning"], "AI named in postings"),
    (1, "The Role of Business", True, "posting", ["business development", "finance"], "business and finance demand"),
    (1, "Effective Workplace Communication", True, "rating", ["Speaking", "Writing"], "O*NET Speaking, Writing"),
    (1, "Keeping Yourself Safe Online", True, "posting", ["cybersecurity"], "cybersecurity named in postings"),
    (1, "Microsoft Outlook Essentials", True, "unstated", ["Microsoft Outlook"], "Outlook expected, rarely stated"),
    (1, "Problem Solving", True, "rating", ["Complex Problem Solving"], "O*NET Complex Problem Solving"),
    (1, "Basic Python Workshop", False, "posting", ["python"], "Python named in postings"),
    (1, "Presenting using PowerPoint", False, "unstated", ["Microsoft PowerPoint"], "PowerPoint expected, rarely stated"),
    (1, "Writing Well Using Microsoft Word", False, "unstated", ["Microsoft Office software"], "Office expected, never stated"),
    (1, "Video Conferencing with Microsoft Teams", False, "none", [], "no posting or O*NET signal"),
    (1, "Collaboration Toolkit", False, "rating", ["Coordination"], "O*NET Coordination"),
    (1, "Critical Thinking (Tier 1)", False, "rating", ["Critical Thinking"], "O*NET Critical Thinking"),
    (1, "Evaluating Your Sources", False, "rating", ["Reading Comprehension"], "O*NET Reading Comprehension"),
    (1, "Public Speaking", False, "rating", ["Speaking"], "O*NET Speaking"),
    (1, "SEO Content Writing", False, "posting", ["seo", "content writing", "copywriting"], "SEO, content writing"),
    (1, "Set Goals to Manage Your Time / SMART Goals", False, "rating", ["Time Management"], "O*NET Time Management"),
    (1, "Introduction to Business Models", False, "posting", ["business development"], "business development"),
    (1, "Creativity: From Spark to Seed", False, "none", [], "no posting or O*NET signal"),
    (1, "Atlas of Creative Tools", False, "none", [], "no posting or O*NET signal"),
    (2, "AI Essentials 2 / AWS Generative AI", True, "posting", ["ai", "generative ai", "llm"], "AI, generative AI"),
    (2, "Fundamentals of Digital Enterprises", True, "posting", ["ecommerce", "e commerce systems", "digital marketing"], "e-commerce, digital"),
    (2, "Fundamentals of Excel for Data Management", True, "unstated", ["Microsoft Excel"], "Excel expected, rarely stated"),
    (2, "Project Management Fundamentals", True, "posting", ["agile", "scrum", "project management"], "agile, scrum, PM"),
    (2, "Critical Thinking (SGT201)", True, "rating", ["Critical Thinking"], "O*NET Critical Thinking"),
    (2, "Teamwork and Conflict Resolution", True, "rating", ["Coordination", "Social Perceptiveness"], "O*NET Coordination"),
    (2, "Achiever Capabilities: Employable Soft Skills", True, "rating", ["Active Learning", "Monitoring"], "O*NET Active Learning"),
    (2, "Finding a Job", True, "outside", [], "job search"),
    (2, "How to Write a Cover Letter", True, "outside", [], "job search"),
    (2, "How to Write Your CV/Resume", True, "outside", [], "job search"),
    (2, "Interview Skills", True, "outside", [], "job search"),
    (2, "Professional Networking", True, "outside", [], "job search"),
    (2, "Intermediate Excel", False, "posting", ["data analysis", "power bi"], "data analysis, Power BI"),
    (2, "Advanced Excel", False, "posting", ["data analysis", "financial reporting"], "data analysis, reporting"),
    (2, "Intermediate Python / for Data Analysis", False, "posting", ["python", "data analysis"], "Python, data analysis"),
    (2, "Programming in Java", False, "posting", ["java"], "Java named in postings"),
    (2, "Intermediate AI in Business", False, "posting", ["ai", "artificial intelligence"], "AI named in postings"),
    (2, "Foundational Skills for Excelling as a Leader", False, "posting", ["leadership"], "leadership"),
    (2, "SEO Marketing", False, "posting", ["digital marketing", "seo"], "digital marketing, SEO"),
    (2, "Powerful Presentations", False, "unstated", ["Microsoft PowerPoint"], "PowerPoint expected, rarely stated"),
    (2, "Design Thinking", False, "posting", ["design thinking", "ui/ux design"], "UI/UX, design thinking"),
    (2, "Situational Adaptability: Flexible Leadership", False, "rating", ["Judgment and Decision Making"], "O*NET Judgment"),
    (3, "Full Stack Developer Certificate", False, "posting", ["sql", "javascript", "java", "react", "css"], "SQL, JavaScript, Java"),
    (3, "AWS Cloud Computing Certificate", False, "posting", ["cloud", "aws"], "cloud, AWS"),
    (3, "Python Data Science Certificate", False, "posting", ["python", "data science", "machine learning"], "Python, data science"),
    (3, "Business Analytics Certificate", False, "posting", ["data analysis", "power bi", "tableau"], "data analysis, BI"),
    (3, "AI in Business Certificate", False, "posting", ["ai", "artificial intelligence"], "AI named in postings"),
    (3, "Google IT Support Certificate", False, "posting", ["network administration", "linux"], "networking, Linux"),
    (3, "ASU Salesforce Developer Academy", False, "posting", ["salesforce", "crm"], "Salesforce, CRM"),
    (3, "Business Analysis Fundamentals (IIBA ECBA)", False, "posting", ["stakeholder management", "requirements gathering"], "stakeholders, requirements"),
    (3, "ServiceNow Certified System Administrator", False, "posting", ["servicenow", "itil"], "ServiceNow, ITIL"),
    (3, "Workday Pro Administrator", False, "posting", ["workday", "hris"], "Workday not named in any posting"),
]


def evidence(kind, keys):
    """(strength number, label, grade)."""
    if kind == "posting":
        v = max([TREE.get(k, 0) for k in keys] or [0])
        g = "good" if v >= 700 else "moderate" if v >= 150 else "weak"
        return v, f"{v:,} postings", g
    if kind == "unstated":
        e, o = GAP.get(keys[0], (0, 0))
        return e, f"{e:,} expected, {o:,} state it", "good" if e >= 3000 else "moderate"
    if kind == "rating":
        v = max(ONET.get(k, 0) for k in keys)
        return v, f"importance {v:.2f} of 5", "good" if v >= 3.5 else "moderate" if v >= 3.0 else "weak"
    if kind == "outside":
        return 0, "not measurable from postings", "outside"
    return 0, "no evidence", "weak"


GRADED = [(t, c, req, kind, why) + evidence(kind, keys) for t, c, req, kind, keys, why in COURSES]

# ── career areas and their learning paths ─────────────────────────────────
# Areas (keys of paths.json) group the paths for the overview figures. Each
# path = target O*NET occupations (code prefixes) + an optional title pattern
# that narrows a shared occupation (Software Developers -> full-stack vs
# backend), courses per tier in recommended order (the first elective is the
# priority one), and a note on what the catalogue lacks for it.
AREAS = [("software", "Software Development"), ("cloud_it", "Cloud & IT Infrastructure"), ("data", "Data & Analytics"),
         ("sales", "Sales, Marketing & Customer"), ("business", "Business, Projects & Finance"),
         ("hr_admin", "HR & Office Administration"), ("creative", "Creative, Media & Communications"),
         ("engineering", "Engineering, Construction & Operations"), ("public", "Public Service, Legal & Social Impact")]
# One colour per career area (page, PDF and report figures). Neighbouring areas alternate dark and light
# fills, so each adjacent pair stays at least 24 OKLab units apart under normal vision and all three
# colour-vision deficiencies; labels reach at least 5.1:1 against their text colour. (fill, text)
AREA_COLOURS = {"software": ("#2F5FBF", "#FFFFFF"), "cloud_it": ("#8CCFEA", "#191919"), "data": ("#6E45B8", "#FFFFFF"),
                "sales": ("#F2A0B5", "#191919"), "business": ("#A65A1E", "#FFFFFF"), "hr_admin": ("#C9B3EE", "#191919"),
                "creative": ("#B0478F", "#FFFFFF"), "engineering": ("#BFE08A", "#191919"), "public": ("#3F6E7A", "#FFFFFF")}
SW = ["15-1252", "15-1254", "15-1253", "15-1251", "15-1255"]
SUBPATHS = [
    dict(area="software", key="fullstack", name="Full-Stack Web Developer", occ=SW,
         title=r"full.?stack|front.?end|\bweb\b|react|angular|vue|javascript|\bui\b|\bux\b",
         t1=["Basic Python Workshop", "Critical Thinking (Tier 1)", "Collaboration Toolkit"],
         t2=["Programming in Java", "Design Thinking", "Intermediate Python / for Data Analysis"],
         t3=["Full Stack Developer Certificate", "AWS Cloud Computing Certificate"],
         why='The path progresses from introductory Python to Java and then to the Full Stack Developer Certificate, which covers Java, Spring Boot, HTML/CSS, JavaScript and databases. The AWS certification follows, reflecting the frequency with which cloud deployment is requested alongside web development skills.',
         gap='No standalone course in JavaScript, React or SQL; these skills are covered only within the Full Stack Developer Certificate.'),
    dict(area="software", key="backend", name="Backend & Cloud-Native Developer", occ=SW,
         title=r"back.?end|\bjava\b|\.net|c#|python|golang|\bgo\b|node|\bapi\b|platform|devops|\bsre\b|kotlin|php|scala",
         t1=["Basic Python Workshop", "Evaluating Your Sources", "Collaboration Toolkit"],
         t2=["Programming in Java", "Intermediate Python / for Data Analysis", "Intermediate AI in Business"],
         t3=["Full Stack Developer Certificate", "AWS Cloud Computing Certificate"],
         why='Two programming languages precede the certification, consistent with backend postings that request Java, Python or C#. The AWS certification is the secondary credential, reflecting the prevalence of CI/CD, DevOps and cloud requirements in these postings.',
         gap='No course in DevOps, Docker, Kubernetes, Microsoft Azure or C#/.NET.'),
    dict(area="software", key="qa", name="QA & Test Automation", occ=SW, title=r"\bqa\b|test|quality assurance|\bsdet\b",
         t1=["Basic Python Workshop", "Critical Thinking (Tier 1)", "Evaluating Your Sources"],
         t2=["Intermediate Python / for Data Analysis", "Programming in Java", "Advanced Excel"],
         t3=["Full Stack Developer Certificate"],
         why='Test automation relies on scripting; the path therefore develops Python and Java, followed by the Full Stack Developer Certificate to build familiarity with the systems under test.',
         gap='No software testing course or recognized testing certification (for example, ISTQB).'),
    dict(area="software", key="swgeneral", name="Software Developer (General)", occ=SW, title=None, not_title=True,
         t1=["Basic Python Workshop", "Critical Thinking (Tier 1)", "Collaboration Toolkit"],
         t2=["Programming in Java", "Intermediate Python / for Data Analysis", "Intermediate AI in Business"],
         t3=["Full Stack Developer Certificate", "AWS Cloud Computing Certificate"],
         why="Developer postings that do not specify a front-end, back-end or testing focus; the path combines two programming languages with the Full Stack Developer Certificate as the broadest development credential.",
         gap="No standalone course in SQL, Git or software engineering practices."),
    dict(area="cloud_it", key="cloud", name="Cloud Engineer", occ=["15-1299.08", "15-1241", "15-1299.05", "15-1212"],
         title=None,
         t1=["Basic Python Workshop", "Critical Thinking (Tier 1)", "Evaluating Your Sources"],
         t2=["Intermediate Python / for Data Analysis", "Programming in Java", "Intermediate AI in Business"],
         t3=["AWS Cloud Computing Certificate", "Google IT Support Certificate"],
         why='The path establishes scripting proficiency before the AWS Cloud Practitioner track. The Google IT Support Certificate provides the networking and operating-system foundation these roles assume.',
         gap='No Microsoft Azure course, although Azure is requested at a frequency comparable to AWS.'),
    dict(area="cloud_it", key="itsupport", name="IT Support & Service Management",
         occ=["15-1232", "15-1231", "15-1244", "11-3021", "15-1299.00", "15-1299.04", "15-1299.06", "15-1299.07"], title=None,
         t1=["Writing Well Using Microsoft Word", "Public Speaking", "Collaboration Toolkit"],
         t2=["Intermediate Excel", "Situational Adaptability: Flexible Leadership", "Powerful Presentations"],
         t3=["Google IT Support Certificate", "ServiceNow Certified System Administrator", "AWS Cloud Computing Certificate"],
         why='IT support roles depend substantially on written and verbal communication; the Tier 1 and Tier 2 selections reflect this. The certification sequence progresses from Google IT Support to IT service management and then cloud computing.',
         gap='ISACA networking and cybersecurity referral courses remain pending in the program workplan.'),
    dict(area="data", key="analyst", name="Data Analyst / BI", occ=["15-2051.01", "15-2031"], title=None,
         t1=["Basic Python Workshop", "Evaluating Your Sources", "Presenting using PowerPoint"],
         t2=["Intermediate Excel", "Advanced Excel", "Intermediate Python / for Data Analysis"],
         t3=["Business Analytics Certificate", "Python Data Science Certificate"],
         why='The path progresses from Excel to Python and then to business intelligence. Analyst postings frequently request SQL, Power BI and Tableau, which the Business Analytics Certificate addresses, together with the ability to present findings.',
         gap='No standalone course in SQL or Power BI.'),
    dict(area="data", key="scientist", name="Data Scientist / ML", occ=["15-2051.00", "15-2041", "15-1221"], title=None,
         t1=["Basic Python Workshop", "Critical Thinking (Tier 1)", "Evaluating Your Sources"],
         t2=["Intermediate Python / for Data Analysis", "Advanced Excel", "Intermediate AI in Business"],
         t3=["Python Data Science Certificate", "AI in Business Certificate"],
         why='Python is developed throughout the path, culminating in the Python Data Science Certificate (Pandas, NumPy and scikit-learn). The AI in Business Certificate addresses the application of models to business problems.',
         gap='No course in statistics or machine-learning engineering beyond the certification.'),
    dict(area="data", key="engineer", name="Data Engineer", occ=["15-1243", "15-1242"], title=None,
         t1=["Basic Python Workshop", "Critical Thinking (Tier 1)", "Evaluating Your Sources"],
         t2=["Intermediate Python / for Data Analysis", "Programming in Java", "Advanced Excel"],
         t3=["Python Data Science Certificate", "AWS Cloud Computing Certificate"],
         why='Data pipelines are built in Python and operated in cloud environments; the path accordingly pairs the Python Data Science Certificate with AWS certification.',
         gap='The pending database course is of particular importance: SQL is the most frequently requested skill in the data career area.'),
    dict(area="sales", key="salesbd", name="Sales & Business Development", occ=["41-", "11-2022"], title=None,
         t1=["Presenting using PowerPoint", "Public Speaking", "Introduction to Business Models"],
         t2=["Powerful Presentations", "Intermediate AI in Business", "Intermediate Excel"],
         t3=["ASU Salesforce Developer Academy", "AI in Business Certificate"],
         why='The path prioritizes presentation and pitching skills, followed by customer relationship management. Salesforce and CRM are the most frequently requested tools in these postings.',
         gap='The available Salesforce course is a developer program; sales roles require a Salesforce user or administrator course.'),
    dict(area="sales", key="marketing", name="Digital Marketing",
         occ=["11-2021", "11-2011", "13-1161", "27-3031", "11-2032"], title=None,
         t1=["SEO Content Writing", "Presenting using PowerPoint", "Set Goals to Manage Your Time / SMART Goals"],
         t2=["SEO Marketing", "Design Thinking", "Intermediate Excel"],
         t3=["AI in Business Certificate", "Business Analytics Certificate"],
         why='The path develops content and search engine optimization skills before campaign analysis, consistent with marketing postings that pair digital marketing with analytics.',
         gap='No course in paid media, social media analytics or marketing automation.'),
    dict(area="sales", key="customer", name="Customer Service & Success", occ=["43-4051"], title=None,
         t1=["Public Speaking", "Writing Well Using Microsoft Word", "Collaboration Toolkit"],
         t2=["Situational Adaptability: Flexible Leadership", "Intermediate Excel", "Powerful Presentations"],
         t3=["AI in Business Certificate"],
         why='O*NET rates active listening, speaking and service orientation as the most important skills for customer-facing roles; the elective selections therefore emphasize communication.',
         gap='No customer success or CRM user course; no closely matching certification is available for this path.'),
    dict(area="business", key="pm", name="Project Manager", occ=["13-1082", "15-1299.09"], title=None,
         t1=["Collaboration Toolkit", "Presenting using PowerPoint", "Critical Thinking (Tier 1)"],
         t2=["Foundational Skills for Excelling as a Leader", "Situational Adaptability: Flexible Leadership", "Advanced Excel"],
         t3=["Business Analysis Fundamentals (IIBA ECBA)"],
         why="Project Management Fundamentals is part of the program's required core; this path adds leadership and stakeholder management, which these postings request alongside agile and scrum methods.",
         gap='The CAPM preparation course (CIS 560) listed in the program workplan is not yet available.'),
    dict(area="business", key="ba", name="Business Analyst", occ=["13-1111", "13-1199", "15-1211"], title=None,
         t1=["Critical Thinking (Tier 1)", "Evaluating Your Sources", "Presenting using PowerPoint"],
         t2=["Advanced Excel", "Intermediate AI in Business", "Design Thinking"],
         t3=["Business Analysis Fundamentals (IIBA ECBA)", "Business Analytics Certificate"],
         why='The path addresses requirements and stakeholder analysis through the IIBA ECBA certification, followed by the analytical dimension through the Business Analytics Certificate.',
         gap='No significant gap identified; process-modelling tools are not currently taught.'),
    dict(area="business", key="finops", name="Finance & Operations",
         occ=["11-3031", "11-1021", "11-1011", "13-2011", "13-2051", "13-2031", "13-2054", "13-2041", "11-3071",
              "11-3061", "13-1081", "13-1023", "13-1041", "11-9199"], title=None,
         t1=["Introduction to Business Models", "Critical Thinking (Tier 1)", "Presenting using PowerPoint"],
         t2=["Intermediate Excel", "Advanced Excel", "Foundational Skills for Excelling as a Leader"],
         t3=["Business Analytics Certificate", "AI in Business Certificate"],
         why='Excel is the principal working tool in finance and operations roles; the certifications extend this foundation with analytics and AI applications.',
         gap='No course in accounting, financial reporting or ERP systems (for example, SAP), although finance is the most frequently requested skill in this path.'),
    dict(area="hr_admin", key="hr", name="HR & Talent",
         occ=["13-1071", "11-3121", "13-1151", "11-3131", "11-3111", "13-1141", "43-4161"], title=None,
         t1=["Writing Well Using Microsoft Word", "Public Speaking", "Collaboration Toolkit"],
         t2=["Foundational Skills for Excelling as a Leader", "Situational Adaptability: Flexible Leadership", "Intermediate Excel"],
         t3=["Workday Pro Administrator"],
         why='The path develops interpersonal and leadership skills before the HR information system. O*NET identifies Workday and applicant tracking software as in demand for Human Resources Specialists.',
         gap='Workday is not named in any posting; its certification is supported by O*NET data alone. No course in recruitment or labor law.'),
    dict(area="hr_admin", key="office", name="Executive & Office Administration",
         occ=["43-6011", "43-6014", "11-3012", "43-"], title=None,
         t1=["Writing Well Using Microsoft Word", "Presenting using PowerPoint", "Video Conferencing with Microsoft Teams"],
         t2=["Intermediate Excel", "Advanced Excel", "Powerful Presentations"],
         t3=[],
         why='Proficiency in office software is central to these roles: O*NET identifies Microsoft Word, Outlook, PowerPoint, Excel and video conferencing tools as in demand for executive assistants. Microsoft Teams, although weakly supported across overall demand, is relevant to this path.',
         gap='No Tier 3 certification in the current catalogue matches this path, which concludes at Tier 2. A Microsoft Office Specialist certification would address this gap.'),
    # ── Paths for occupations outside the original six areas. Each "fallback" path
    # also takes any not-yet-claimed occupation in its SOC prefixes, so no
    # classified posting is left without a path; claimed codes are never counted twice.
    dict(area="business", key="banking", name="Banking & Financial Services",
         occ=["13-2072", "13-2052", "13-2099", "15-2011", "13-2061", "13-2053", "43-3071", "43-4141"], title=None,
         t1=["The Role of Business", "Critical Thinking (Tier 1)", "Public Speaking"],
         t2=["Intermediate Excel", "Advanced Excel", "Foundational Skills for Excelling as a Leader"],
         t3=["Business Analytics Certificate"],
         why="Lending, advisory and financial-specialist roles combine quantitative analysis with client communication; the path develops Excel-based analysis alongside presentation and client-facing skills.",
         gap="No course in credit analysis, financial regulation or financial planning; no banking-specific certification."),
    dict(area="creative", key="design", name="Graphic & Digital Design",
         occ=["27-1"], title=None, fallback=True,
         t1=["Presenting using PowerPoint", "SEO Content Writing", "Critical Thinking (Tier 1)"],
         t2=["Design Thinking", "SEO Marketing", "Intermediate Excel"],
         t3=["AI in Business Certificate"],
         why="Design roles request visual design tools and user-centred methods; the path builds design thinking and digital presentation skills.",
         gap="No course in Adobe Creative Suite, Figma or visual design fundamentals; no design certification is available."),
    dict(area="creative", key="media", name="Writing, Media & Communications",
         occ=["27-2", "27-3", "27-4"], title=None, fallback=True,
         t1=["SEO Content Writing", "Writing Well Using Microsoft Word", "Public Speaking"],
         t2=["SEO Marketing", "Powerful Presentations", "Design Thinking"],
         t3=["AI in Business Certificate"],
         why="Writing and media roles depend on written communication and digital publishing; the path develops content writing, search optimization and presentation skills.",
         gap="No course in journalism, video production or editing software; no media certification is available."),
    dict(area="engineering", key="engconst", name="Engineering, Construction & Production",
         occ=["17-", "11-9041", "11-9021", "11-3051", "47-", "49-", "51-", "19-4", "19-5011", "45-", "11-9013"],
         title=None, fallback=True,
         t1=["Problem Solving", "Fundamentals of Excel for Data Management", "Keeping Yourself Safe Online"],
         t2=["Advanced Excel", "Project Management Fundamentals", "Foundational Skills for Excelling as a Leader"],
         t3=["Business Analysis Fundamentals (IIBA ECBA)"],
         why="Engineering, construction and production roles rely on technical problem solving, project coordination and quantitative analysis; the path emphasizes these transferable skills.",
         gap="No course in CAD (AutoCAD, Revit), engineering design or occupational health and safety; no engineering certification is available."),
    dict(area="engineering", key="hospitality", name="Hospitality, Facilities & Security Operations",
         occ=["11-9051", "11-9081", "11-3013", "11-9141", "11-9071", "13-1121", "35-", "37-", "39-", "33-", "53-"],
         title=None, fallback=True,
         t1=["Microsoft Outlook Essentials", "Public Speaking", "Problem Solving"],
         t2=["Intermediate Excel", "Foundational Skills for Excelling as a Leader", "Situational Adaptability: Flexible Leadership"],
         t3=["Business Analytics Certificate"],
         why="Service, facilities and security operations combine team supervision, customer service and operational planning; the path develops leadership and operational skills.",
         gap="No course in hospitality management, facilities management or security operations; no closely matching certification is available."),
    dict(area="public", key="legal", name="Legal & Compliance",
         occ=["23-", "13-2099.04", "13-1041.0"], title=None, fallback=True,
         t1=["Evaluating Your Sources", "Critical Thinking (Tier 1)", "Writing Well Using Microsoft Word"],
         t2=["Effective Workplace Communication", "Situational Adaptability: Flexible Leadership", "Advanced Excel"],
         t3=["Business Analysis Fundamentals (IIBA ECBA)"],
         why="Legal and compliance roles depend on reading comprehension, analytical judgement and precise writing; the path prioritizes these skills.",
         gap="No course in law, regulatory compliance or contract management; no legal certification is available."),
    dict(area="public", key="social", name="Social Impact, Education & Health Programs",
         occ=["11-9151", "11-9111", "11-9121", "11-9032", "11-9033", "11-9039", "11-2033", "21-", "25-", "29-", "31-", "19-"],
         title=None, fallback=True,
         t1=["Public Speaking", "Collaboration Toolkit", "Writing Well Using Microsoft Word"],
         t2=["Project Management Fundamentals", "Foundational Skills for Excelling as a Leader", "Intermediate Excel"],
         t3=["Business Analytics Certificate"],
         why="Program management in the social, education and health sectors combines stakeholder engagement, reporting and project delivery; the path develops these management skills.",
         gap="No course in monitoring and evaluation, grant management or public health; no sector-specific certification is available."),
    dict(area="business", key="biz_other", name="Business & Professional Services",
         occ=["11-", "13-", "15-", "41-", "43-", "27-", "17-", "19-", "23-", "21-", "25-", "29-", "31-", "33-", "35-", "37-", "39-",
              "45-", "47-", "49-", "51-", "53-", "55-"], title=None, fallback=True,
         t1=["Critical Thinking (Tier 1)", "Fundamentals of Excel for Data Management", "Writing Well Using Microsoft Word"],
         t2=["Effective Workplace Communication", "Intermediate Excel", "Project Management Fundamentals"],
         t3=["Business Analytics Certificate"],
         why="Management and professional roles outside the defined career areas share core requirements for analysis, communication, planning and organization; the path covers these general professional skills.",
         gap="These postings span many specialist occupations; specialist courses are not available in the current catalogue."),
]
for sp in SUBPATHS:   # every course named must exist in the graded catalogue
    for c in sp["t1"] + sp["t2"] + sp["t3"]:
        assert c in {r[1] for r in GRADED}, c


def claimed_by_specific(code: str) -> bool:
    """True when a non-fallback path already targets this occupation code."""
    return any(not sp.get("fallback") and _match(sp, code) for sp in SUBPATHS)


def _match(sp, code):
    if not any(code.startswith(x) for x in sp["occ"]):
        return False
    if "43-" in sp["occ"] and sp["key"] != "biz_other" and (code.startswith("43-4051") or code.startswith("43-4161")):
        return False
    return True


def in_path(sp, code: str | None, title: str) -> bool:
    """The single rule for whether a posting belongs to a learning path.

    Specific paths match their occupation codes (and title pattern). Fallback
    paths take only codes no specific path claims, and only the FIRST fallback
    in list order that matches, so each such posting is counted once. Developer
    postings that match no software title pattern are left for review.
    """
    import re as _re
    if not code or not _match(sp, code):
        return False
    if sp.get("title") and not _re.search(sp["title"], title, _re.I):
        return False
    if sp.get("not_title") and any(o.get("title") and o["area"] == sp["area"] and _re.search(o["title"], title, _re.I)
                                   for o in SUBPATHS):
        return False
    if sp.get("fallback"):
        if claimed_by_specific(code):
            return False
        for other in SUBPATHS:
            if other.get("fallback") and _match(other, code):
                return other is sp
    return True


def subpath_stats():
    import re as _re
    from collections import Counter as _C
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from onet_layer import load_occupations
    from skill_tree import norm
    from learning_paths_data import NOT_SKILLS
    occ = load_occupations()
    assign = {r["posting_id"]: r["onet_code"] for r in csv.DictReader(open(ROOT / "output" / "after" / "posting_assignments.csv"))}
    posts = list(csv.DictReader(open(ROOT / "data" / "postings.csv")))
    stats = {}
    for sp in SUBPATHS:
        n, occs, sk = 0, _C(), _C()
        pat = _re.compile(sp["title"], _re.I) if sp["title"] else None
        for r in posts:
            code = assign.get(r["id"])
            if not in_path(sp, code, r["title"]):
                continue
            n += 1
            occs[occ[code].title] += 1
            seen = set()
            for x in [x for x in _re.split(r"[,;|]", r["technologies"]) if x.strip()] + [s for s in r["esco_skills"].split("|") if s]:
                t = norm(x)
                if t and t not in NOT_SKILLS and t not in seen:
                    seen.add(t); sk[t] += 1
        stats[sp["key"]] = {"postings": n, "occupations": occs.most_common(4),
                            "skills": [(t, c, c / n) for t, c in sk.most_common(8)] if n else []}
    # Software postings that match none of the three title patterns.
    import re as _re2
    pats = [_re2.compile(sp["title"], _re2.I) for sp in SUBPATHS if sp["area"] == "software" and sp.get("title")]
    stats["_software_general"] = sum(1 for r in posts if assign.get(r["id"]) and any(assign[r["id"]].startswith(x) for x in SW)
                                     and not any(p_.search(r["title"]) for p_ in pats))
    json.dump(stats, open(OUT / "subpaths.json", "w"), indent=1)
    return stats


SP = subpath_stats()
NAMES = dict(AREAS)
MIXF = OUT / "mix.json"
MIX = json.load(open(MIXF)) if MIXF.exists() else None   # written by learning_paths_mix.py
ROLE_C = {"career": "#1f62d6", "foundation": "#5d6676", "employability": "#23854a", "certificate": "#e0a800"}
ROLE_N = {"career": "Career-specific", "foundation": "Foundation", "employability": "Employability", "certificate": "Certificate"}


def coverage(p):
    """Share of the path's top named skills (weighted by share) taught by a selected course."""
    teach = {c["name"]: set(c["teaches"]) for c in MIX["catalog"]}
    taught = set().union(*[teach[x["name"]] for t in ("1", "2", "3") for x in p["picks"][t]])
    den = sum(v for _s, v in p["top_skills"])
    return sum(v for s_, v in p["top_skills"] if s_ in taught) / den if den else 0.0, taught


# ── figures ─────────────────────────────────────────────────────────────────
def fig_architecture():
    fig, ax = plt.subplots(figsize=(9.6, 6.6))
    ax.set_xlim(0, 100); ax.set_ylim(0, 70); ax.axis("off")
    tiers = [(2, "Tier 1: Foundational Skills", "6 courses · about 10 h · self-paced", [("career", 3), ("foundation", 3)]),
             (35, "Tier 2: Applied & Professional", "12 courses · 50–60 h · self-paced",
              [("career", 5), ("foundation", 4), ("employability", 3)]),
             (68, "Tier 3: Career Certification", "6–15 weeks · cohort", [("certificate", 1)])]
    for x, name, sub, slots in tiers:
        ax.add_patch(FancyBboxPatch((x, 61), 30, 7, boxstyle="square,pad=0", fc=TIER_Y, ec="none"))
        ax.text(x + 1, 65.6, name, fontsize=7.6, fontweight="bold", color=INK, va="center")
        ax.text(x + 1, 62.8, sub, fontsize=6.2, color=INK, va="center")
        ax.add_patch(FancyBboxPatch((x, 49), 30, 10.5, boxstyle="round,pad=0.25,rounding_size=0.8", fc="white", ec=GRID, lw=0.9))
        i = 0
        for role, k in slots:
            for _ in range(k):
                ax.add_patch(FancyBboxPatch((x + 1.2 + (i % 8) * 3.5, 55.5 - (i // 8) * 3.6), 2.6, 2.6,
                                            boxstyle="round,pad=0,rounding_size=0.4", fc=ROLE_C[role], ec="none"))
                i += 1
        ax.text(x + 1.2, 50.6, " + ".join(f"{k} {ROLE_N[r].lower()}" for r, k in slots), fontsize=6.0, color=INK2)
    for a_, b_ in ((32.3, 34.7), (65.3, 67.7)):
        ax.plot([a_, b_], [64.5, 64.5], ls=(0, (3, 3)), color=INK2, lw=0.9)
    ax.text(2, 45, "Every learning path fills these slots with its own mix, chosen from the whole catalogue", fontsize=6.8,
            color=INK2, style="italic")
    y = 40
    for key, area in AREAS:
        ps = [p for p in MIX["paths"] if p["area"] == key]
        ax.add_patch(FancyBboxPatch((2, y - 2.3), 1.0, 4.6, boxstyle="square,pad=0", fc=PATH_C[key], ec="none"))
        ax.text(4, y, area, fontsize=7.0, fontweight="bold", color=INK, va="center")
        x = 32
        for p in ps:
            w = 3 + 0.92 * len(p["name"])
            ax.add_patch(FancyBboxPatch((x, y - 2.2), w, 4.4, boxstyle="round,pad=0.2,rounding_size=0.7", fc=PATH_C[key],
                                        alpha=0.12, ec=PATH_C[key], lw=0.8))
            ax.text(x + 1.2, y, f"{p['name']}  ·  {p['postings']:,}", fontsize=5.9, color=INK, va="center")
            x += w + 1.6
        y -= 6.6
    ax.text(32, 43.0, "Learning paths  ·  postings", fontsize=6.2, color=MUTED)
    ax.text(4, 43.0, "Career area", fontsize=6.2, color=MUTED)
    fig.savefig(OUT / "lp1_architecture.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def fig_matrix():
    paths = MIX["paths"]
    rows = []
    for t in (1, 2, 3):
        cs = [c for c in MIX["catalog"] if c["tier"] == t]
        cnt = {c["name"]: sum(1 for p in paths if any(x["name"] == c["name"] for x in p["picks"][str(t)])) for c in cs}
        rows.append(("tier", t))
        rows += [("c", c["name"], cnt[c["name"]]) for c in sorted(cs, key=lambda c: -cnt[c["name"]])]
    fig, ax = plt.subplots(figsize=(8.8, 0.16 * len(rows) + 1.9))
    nP = len(paths)
    x0, cw = 0.44, 0.46 / nP
    y = 0
    for r in rows:
        if r[0] == "tier":
            ax.add_patch(plt.Rectangle((0, y - 0.45), 1, 0.9, transform=ax.get_yaxis_transform(), fc=TIER_Y, ec="none"))
            ax.text(0.005, y, f"Tier {r[1]}", fontsize=6.6, fontweight="bold", color=INK, va="center", transform=ax.get_yaxis_transform())
        else:
            ax.text(0.005, y, r[1], fontsize=5.9, color=INK, va="center", transform=ax.get_yaxis_transform())
            for j, p in enumerate(paths):
                hit = next((x for x in p["picks"][str(rows_tier(rows, y))] if x["name"] == r[1]), None)
                if hit:
                    ax.add_patch(plt.Rectangle((x0 + j * cw + cw * 0.15, y - 0.36), cw * 0.7, 0.72, transform=ax.get_yaxis_transform(),
                                               fc=ROLE_C[hit["role"]], ec="none"))
            ax.text(0.985, y, f"{r[2]}", fontsize=5.9, color=INK2, va="center", ha="right", transform=ax.get_yaxis_transform())
        y += 1
    for j, p in enumerate(paths):
        ax.text(x0 + j * cw + cw / 2, -1.0, p["name"], rotation=60, fontsize=5.6, color=INK, ha="left", va="bottom",
                transform=ax.get_yaxis_transform(), rotation_mode="anchor")
    ax.text(0.985, -1.0, "paths", fontsize=5.8, color=MUTED, ha="right", va="bottom", transform=ax.get_yaxis_transform())
    ax.set_ylim(y, -9.5); ax.set_xlim(0, 1); ax.axis("off")
    handles = [plt.Rectangle((0, 0), 1, 1, fc=ROLE_C[r]) for r in ROLE_C]
    ax.legend(handles, [ROLE_N[r] for r in ROLE_C], loc="upper left", bbox_to_anchor=(0, 1.0), ncol=4, fontsize=6.4, frameon=False)
    ax.set_title("How the 16 paths mix and match the catalogue", loc="left", fontsize=10, fontweight="bold", color=INK, pad=22)
    fig.subplots_adjust(top=0.97, bottom=0.01)
    fig.savefig(OUT / "lp7_matrix_tall.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def rows_tier(rows, y):
    t = 1
    for i, r in enumerate(rows[: int(y) + 1]):
        if r[0] == "tier":
            t = r[1]
    return t


def fig_fit():
    paths = sorted(MIX["paths"], key=lambda p: coverage(p)[0])
    fig, axes = plt.subplots(1, 2, figsize=(9.2, 4.6), gridspec_kw={"width_ratios": [1, 1], "wspace": 0.08})
    ys = np.arange(len(paths))
    for ax, vals, title, fmt in ((axes[0], [coverage(p)[0] for p in paths], "Skill coverage", "{:.0%}"),
                                 (axes[1], [p["scores"][p["picks"]["3"][0]["name"]]["score"] for p in paths], "Certificate fit (0–1)", "{:.2f}")):
        cols = [PATH_C[p["area"]] for p in paths]
        ax.barh(ys, vals, color=cols, height=0.62)
        for y, v in zip(ys, vals):
            ax.text(v + 0.01, y, fmt.format(v), va="center", fontsize=6.6, color=INK)
        ax.set_xlim(0, 1.12); ax.set_xticks([])
        for sp_ in ("top", "right", "bottom"):
            ax.spines[sp_].set_visible(False)
        ax.set_title(title, loc="left", fontsize=8.2, fontweight="bold", color=INK)
        ax.tick_params(length=0, colors=INK2)
    axes[0].set_yticks(ys, [p["name"] for p in paths], fontsize=6.8)
    axes[1].set_yticks(ys, [""] * len(paths))
    axes[1].axvline(0.25, color=WEAK, lw=0.9, ls=(0, (3, 2)))
    axes[1].text(0.26, len(paths) - 0.4, "weak fit below 0.25", fontsize=6.0, color=WEAK)
    fig.suptitle("Technical paths leave named skills untaught; three careers lack a fitting certificate", x=0.01, ha="left",
                 fontsize=9.6, fontweight="bold", color=INK)
    fig.text(0.01, -0.03, "Skill coverage = share of the path's 20 most-named skills (weighted by how often they are named) that at least "
                          "one selected course teaches. Certificate fit = relevance of the best Tier 3 certificate.", fontsize=6.3, color=MUTED)
    fig.savefig(OUT / "lp8_fit.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def fig_demand():
    rows = sorted(((NAMES[k], d["postings"], k) for k, d in PD["paths"].items()), key=lambda r: r[1])
    other = PD["path_postings"].get("unassigned", 0)
    fig, ax = plt.subplots(figsize=(7.4, 3.0))
    ys = np.arange(len(rows))
    ax.barh(ys, [r[1] for r in rows], color=[PATH_C[r[2]] for r in rows], height=0.62)
    for y, (name, n, _k) in zip(ys, rows):
        ax.text(n + 30, y, f"{n:,}  ({n / N:.1%})", va="center", fontsize=7.6, color=INK)
    ax.set_yticks(ys, [r[0] for r in rows], fontsize=8)
    ax.set_xlim(0, max(r[1] for r in rows) * 1.25)
    ax.set_xlabel("Postings whose O*NET occupation the path prepares for", fontsize=7.6, color=INK2)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.tick_params(colors=INK2, labelsize=7.4)
    ax.grid(axis="x", color=GRID, lw=0.6); ax.set_axisbelow(True)
    ax.set_title("Sales and software each carry a fifth of demand", loc="left", fontsize=10, fontweight="bold", color=INK)
    ax.text(0, -0.3, f"{N:,} postings mapped by the Decisions API. Not shown: {other:,} postings in occupations no path targets "
                     f"(e.g. graphic designers, lawyers, writers) and {PD['path_postings'].get('unmapped', 0):,} the model declined.",
            transform=ax.transAxes, fontsize=6.4, color=MUTED, va="top")
    fig.savefig(OUT / "lp2_demand.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def fig_skills():
    fig, axes = plt.subplots(2, 3, figsize=(9.6, 5.4))
    for ax, (key, name, *_r) in zip(axes.ravel(), PATHS):
        sk = PD["paths"][key]["top_skills"][:8][::-1]
        ys = np.arange(len(sk))
        ax.barh(ys, [s[2] for s in sk], color=PATH_C[key], height=0.66)
        for y, s in zip(ys, sk):
            ax.text(s[2] + 0.01, y, f"{s[2]:.0%}", va="center", fontsize=6.4, color=INK)
        ax.set_yticks(ys, [s[0] for s in sk], fontsize=6.8)
        ax.set_xlim(0, 0.8); ax.set_xticks([])
        for sp in ("top", "right", "bottom"):
            ax.spines[sp].set_visible(False)
        ax.tick_params(colors=INK2, length=0)
        ax.set_title(f"{name}  ·  n = {PD['paths'][key]['postings']:,}", loc="left", fontsize=7.6, fontweight="bold", color=INK)
    fig.suptitle("What each path's postings ask for: share of postings naming each skill", x=0.01, ha="left",
                 fontsize=10, fontweight="bold", color=INK)
    fig.text(0.01, -0.01, "Board technology tags and ESCO skills, merged by spelling; sectors and buzzwords (fintech, SaaS, 'AI' "
                          "as a bare tag, 'automation', 'API') excluded. One posting counts once per skill.", fontsize=6.4, color=MUTED)
    fig.tight_layout(h_pad=1.6, w_pad=2.0)
    fig.savefig(OUT / "lp3_skills.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def fig_scorecard():
    gc = {"good": GOOD, "moderate": MOD, "weak": WEAK, "outside": NA}
    rows = sorted(GRADED, key=lambda r: (r[0], ["good", "moderate", "weak", "outside"].index(r[7]), not r[2], r[1]))
    fig, ax = plt.subplots(figsize=(8.6, 0.215 * len(rows) + 1.6))
    y = 0
    ticks = []
    last = None
    for t, c, req, kind, why, v, label, g in rows:
        if t != last:
            ax.text(-0.02, y - 0.1, f"Tier {t}", fontsize=8.2, fontweight="bold", color=INK, transform=ax.get_yaxis_transform(), ha="right")
            y += 1.1 if last else 0.6
            last = t
        ax.scatter([0.03], [y], s=34, color=gc[g], transform=ax.get_yaxis_transform(), zorder=3)
        ax.text(0.06, y, c + ("  (required)" if req else ""), fontsize=6.6, va="center", color=INK, transform=ax.get_yaxis_transform(),
                fontweight="bold" if req else "normal")
        ax.text(0.56, y, why, fontsize=6.2, va="center", color=INK2, transform=ax.get_yaxis_transform())
        ax.text(0.99, y, label, fontsize=6.2, va="center", ha="right", color=INK2, transform=ax.get_yaxis_transform())
        y += 1
    ax.set_ylim(y, -1.2); ax.set_xlim(0, 1); ax.axis("off")
    for i, (g, lab) in enumerate((("good", "good evidence"), ("moderate", "moderate"), ("weak", "weak"),
                                  ("outside", "not measurable from postings"))):
        ax.scatter([0.03 + i * 0.2], [-0.9], s=34, color=gc[g], transform=ax.get_yaxis_transform(), clip_on=False)
        ax.text(0.05 + i * 0.2, -0.9, lab, fontsize=6.6, va="center", color=INK, transform=ax.get_yaxis_transform())
    ax.set_title("Course evidence scorecard: which TEC courses the demand supports", loc="left", fontsize=10,
                 fontweight="bold", color=INK, pad=4, x=-0.12)
    fig.subplots_adjust(top=0.985, bottom=0.01)
    fig.savefig(OUT / "lp4_scorecard_tall.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def fig_unstated():
    names = ["Microsoft Excel", "Microsoft Office software", "Microsoft PowerPoint", "Microsoft Outlook", "Python",
             "Structured query language SQL"]
    rows = [(n.replace(" software", "").replace("Structured query language ", ""), *GAP[n]) for n in names if n in GAP]
    fig, ax = plt.subplots(figsize=(7.4, 2.9))
    ys = np.arange(len(rows))[::-1]
    ax.barh(ys, [r[1] for r in rows], color="#c9c7c0", height=0.6, label="postings whose occupation O*NET says needs it")
    ax.barh(ys, [r[2] for r in rows], color="#2a78d6", height=0.6, label="postings that state it")
    for y, (n, e, o) in zip(ys, rows):
        ax.text(e + 60, y, f"{o:,} of {e:,}  ({o / e:.0%})", va="center", fontsize=7.4, color=INK)
    ax.set_yticks(ys, [r[0] for r in rows], fontsize=8)
    ax.set_xlim(0, max(r[1] for r in rows) * 1.32)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.tick_params(colors=INK2, labelsize=7.2)
    ax.grid(axis="x", color=GRID, lw=0.6); ax.set_axisbelow(True)
    ax.legend(loc="lower right", fontsize=6.6, frameon=False)
    ax.set_title("The office suite is expected almost everywhere and stated almost nowhere", loc="left", fontsize=10,
                 fontweight="bold", color=INK)
    ax.text(0, -0.26, "Expected = mapped postings whose occupation O*NET flags the technology In Demand for (U.S. reference). "
                      "Python and SQL shown for contrast: engineering tools get stated.", transform=ax.transAxes, fontsize=6.4,
            color=MUTED, va="top")
    fig.savefig(OUT / "lp5_unstated.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


GAPS = [("sql", "SQL / relational databases", "only inside Full Stack and data certificates; WP Carey lists a Database course as pending"),
        ("microsoft azure", "Microsoft Azure", "no course; WP Carey notes 'see if anyone is using Azure'"),
        ("devops", "DevOps (Docker, Kubernetes, CI/CD)", "no course"),
        ("power bi", "Power BI / BI dashboards", "partly in Business Analytics Certificate"),
        ("cybersecurity", "Cybersecurity", "Tier 1 awareness only; ISACA referral pending"),
        ("salesforce", "Salesforce for users and admins", "only a developer academy exists")]


def fig_gaps():
    rows = [(lab, TREE.get(k, 0), note) for k, lab, note in GAPS]
    rows.sort(key=lambda r: r[1])
    fig, ax = plt.subplots(figsize=(7.4, 2.8))
    ys = np.arange(len(rows))
    ax.barh(ys, [r[1] for r in rows], color=WEAK, alpha=0.75, height=0.6)
    for y, (lab, v, note) in zip(ys, rows):
        ax.text(v + 30, y + 0.12, f"{v:,}", va="center", fontsize=7.6, color=INK, fontweight="bold")
        ax.text(v + 30, y - 0.22, note, va="center", fontsize=5.9, color=INK2)
    ax.set_yticks(ys, [r[0] for r in rows], fontsize=7.8)
    ax.set_xlim(0, max(r[1] for r in rows) * 1.9)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.tick_params(colors=INK2, labelsize=7.2)
    ax.grid(axis="x", color=GRID, lw=0.6); ax.set_axisbelow(True)
    ax.set_xlabel("Postings naming the skill", fontsize=7.6, color=INK2)
    ax.set_title("High-demand skills the catalogue does not teach on their own", loc="left", fontsize=10, fontweight="bold", color=INK)
    fig.savefig(OUT / "lp6_gaps.png", dpi=300, bbox_inches="tight", facecolor="white")
    plt.close(fig)


# ── the document ────────────────────────────────────────────────────────────
def content():
    hh, bands = CM["head_to_head"], CM["decision_band_audit"]
    acc = [b["acceptable"] for b in bands.values()]
    cov = br.S["coverage"]
    grades = {g: [r for r in GRADED if r[7] == g] for g in ("good", "moderate", "weak", "outside")}
    tot = lambda tier: sum(1 for r in GRADED if r[0] == tier)
    B = []
    add = B.append
    add(("title", "Learning Paths"))
    add(("subtitle", "TEC Tier 1–3 courses arranged into six career paths, matched to measured demand in "
                     f"{N:,} African job postings"))
    add(("meta", "Africa Skills Observatory · TEC curriculum · evidence: Decisions API (gpt-6-luna) mapping of postings "
                 "to O*NET 31.0 · catalogue: TEC_Courses_Workplan.xlsx"))

    add(("h1", "Summary"))
    add(("p", f"Six learning paths cover {sum(d['postings'] for d in PD['paths'].values()) / N:.0%} of the job postings in "
              "the observatory. Each path keeps the program's **required core** — 6 Tier 1 courses (10 hours) and 12 Tier 2 "
              "courses (51 hours) — and adds a small set of electives and one **Tier 3 certificate** chosen from what the "
              "postings for that career actually ask for."))
    add(("table", ["Path", "Postings", "Tier 3 certificate", "Strongest evidence"], [
        [name, f"{PD['paths'][k]['postings']:,} ({PD['paths'][k]['postings'] / N:.0%})", e3[0],
         ", ".join(f"{s} {sh:.0%}" for s, c, sh in PD["paths"][k]["top_skills"][:3])]
        for k, name, e1, e2, e3, why in PATHS], [0.25, 0.15, 0.32, 0.28]))
    add(("p", f"The evidence also grades the catalogue. Of {len(GRADED)} courses, **{len(grades['good'])} have good evidence**, "
              f"{len(grades['moderate'])} moderate and **{len(grades['weak'])} weak**; {len(grades['outside'])} job-search "
              "courses cannot be measured from postings. The weakest are the two creativity courses, Microsoft Teams, "
              "ServiceNow and Workday. The largest unmet demand is **SQL (2,039 postings), Azure (1,292) and DevOps "
              "(1,282)**, none of which has its own course."))
    add(("callout", "**Reading this document.** Demand figures count job postings, not jobs or workers, and come from one "
                    "snapshot of the observatory's database. O*NET ratings are U.S. reference values for the occupation, "
                    "used here as a guide to what a role needs, not as a measurement of African jobs."))

    add(("h1", "1. The program the paths are built from"))
    add(("p", "TEC runs three tiers. Tier 1 builds digital confidence in short self-paced courses; Tier 2 builds job-ready "
              "workplace and technical skills; Tier 3 prepares learners for an industry certification in a cohort. The "
              "workbook's *Required* sheet already fixes a core for the first two tiers, and the hour budgets leave room "
              "for only a few electives before the certificate."))
    add(("table", ["Tier", "Format", "Budget", "Required core (from the workbook)", "Room for electives"], [
        ["1 Foundational", "self-paced, 1–2 h per course", "about 10 h", f"{sum(1 for r in GRADED if r[0] == 1 and r[2])} courses, 10 h", "1–2 short courses, beyond the 10 h"],
        ["2 Applied & Professional", "self-paced, 4–10 h per course", "50–60 h", f"{sum(1 for r in GRADED if r[0] == 2 and r[2])} courses, 51 h", "about 9 h: one elective"],
        ["3 Career Certifications", "cohort, 6–15 weeks", "one certificate", "none", "the path's certificate"],
    ], [0.18, 0.2, 0.12, 0.25, 0.25]))
    add(("figure", "learning_paths/lp1_architecture.png", "Program architecture: the shared core, then six paths. Path "
         "colours are used throughout."))
    add(("p", "Two catalogue inconsistencies affect the paths and should be settled by the program team: the *Required* sheet "
              "places *Effective Workplace Communication* and *The Role of Business* in Tier 1 although the *Courses List* "
              "files them as Tier 2 and Tier 1 *Business Fundamentals*; and it places *Fundamentals of Excel* and "
              "*Fundamentals of Digital Enterprises* in Tier 2 although the list files them as Tier 1. This document follows "
              "the *Required* sheet, the later plan with hours."))

    add(("h1", "2. Where the evidence comes from"))
    add(("p", f"Every posting in the observatory was mapped to an O*NET occupation by the Decisions API pipeline described in "
              f"REPORT.pdf: {cov['onet_identified']['k']:,} of {N:,} postings ({cov['onet_identified']['p']:.1%}) across "
              f"{F['coverage']['onet_distinct_occupations']} occupations. In blind audits its answers were acceptable in "
              f"{min(acc):.0%}–{max(acc):.0%} of postings in every confidence band, and where it disagreed with a plain "
              f"job-title match it was better in {hh['better']['decision']} of {hh['n']} cases. The mapping gives three "
              "kinds of evidence, and each course is graded on the kind that fits what it teaches:"))
    add(("table", ["Evidence", "What it measures", "Used for", "Good", "Moderate", "Weak"], [
        ["Stated skill", "postings that name the skill the course teaches", "technical courses", "≥ 700 postings", "150–699", "< 150"],
        ["Unstated O*NET demand", "postings whose occupation O*NET says needs the tool", "Microsoft productivity", "≥ 3,000 expected", "—", "—"],
        ["O*NET importance", "how important O*NET rates the skill, 1–5, averaged over this demand", "soft skills", "≥ 3.5", "3.0–3.49", "< 3.0"],
        ["Not measurable", "job search: postings say nothing about it", "Tier 2 career courses", "not graded", "", ""],
    ], [0.17, 0.31, 0.17, 0.13, 0.11, 0.11]))
    add(("p", "The three kinds are needed because postings in the database have only a title and tags. Soft skills such as "
              "teamwork never appear in them, and the office suite is assumed rather than written down; grading those courses "
              "on stated skills alone would wrongly mark them as unwanted."))

    add(("h1", "3. Which careers the postings ask for"))
    add(("figure", "learning_paths/lp2_demand.png", "Demand by path: postings whose O*NET occupation the path prepares for."))
    add(("p", "The six paths were drawn around the largest clusters of mapped occupations. The 12% of postings in no path are "
              "spread thinly across many occupations — graphic designers (111), writers, lawyers, architects, food-service "
              "and construction managers — none large enough, or close enough to the catalogue, to anchor a path."))
    add(("figure", "learning_paths/lp3_skills.png", "Skill evidence per path."))

    add(("h1", "4. Which courses the demand supports"))
    add(("figure", "learning_paths/lp4_scorecard_tall.png", "Every TEC course graded by the rule in section 2. Bold = in the "
         "required core."))
    add(("p", "**Good.** The technical core is well supported: AI (1,687 postings), Python (1,458), Java (724), cloud and AWS "
              "(2,137 and 1,289), data analysis (1,613) and the full-stack set (SQL 2,039). The Microsoft productivity courses "
              "are supported by unstated demand: O*NET expects Excel in 6,741 mapped postings and PowerPoint in 5,216, but "
              "postings name them 133 and 1 times. Critical thinking, communication and problem solving are among the "
              "skills O*NET rates most important for this demand (3.5–3.8 of 5)."))
    add(("figure", "learning_paths/lp5_unstated.png", "Expected against stated: why the productivity courses stay."))
    add(("p", "**Weak.** *Creativity: From Spark to Seed*, *Atlas of Creative Tools* and *Video Conferencing with Microsoft "
              "Teams* have no support in the postings or in O*NET. *ServiceNow* is named in 34 postings (ITIL, the framework it "
              "certifies, in 112) and *Workday* in none, although O*NET flags Workday In Demand for HR Specialists (149 "
              "postings), so it is kept only in the HR path, with that caveat. *Design Thinking* is moderate on UI/UX demand "
              "(373) but named itself in only 58 postings; *SEO* is named in 194."))
    add(("p", "**Not measurable.** The five job-search courses (finding a job, CV, cover letter, interviews, networking) teach "
              "how to get hired, which no posting describes. They stay in the required core on the program's own reasoning, "
              "not on this evidence."))

    add(("h1", "5. The six learning paths"))
    add(("p", "Each path = the required core (section 1) + the electives and certificate below. Electives were chosen as the "
              "best-evidenced courses for the path that are not already required, within the Tier 2 budget of about 9 "
              "elective hours."))
    gmap = {r[1]: r for r in GRADED}
    for key, name, e1, e2, e3, why in PATHS:
        d = PD["paths"][key]
        add(("h2", f"5.{[p[0] for p in PATHS].index(key) + 1} {name}"))
        occs = ", ".join(f"{o} ({n:,})" for o, n in d["top_occupations"][:4])
        add(("p", f"**For** {d['postings']:,} postings ({d['postings'] / N:.0%}): {occs}. {why}"))
        rows = []
        for tier, items in ((1, e1), (2, e2), (3, e3)):
            for c in items:
                r = gmap[c]
                rows.append([f"Tier {tier}", c, r[7], r[6]])
        add(("table", ["Tier", "Course", "Evidence", "Basis"], rows, [0.1, 0.46, 0.14, 0.3]))

    add(("h1", "6. Demand the catalogue does not meet"))
    add(("figure", "learning_paths/lp6_gaps.png", "Skills named in many postings with no course of their own."))
    add(("p", "The open items in the workbook's WP Carey sheet can now be answered with numbers. **Azure** — marked 'not likely, "
              "see if anyone is using Azure' — is named in 1,292 postings, as many as AWS (1,289). The pending **Database** "
              "course would serve the single most-named skill, SQL (2,039). **Python Data Science** — marked 'wait, see if "
              "it's a relevant skill' — is the best-supported certificate for the data path (Python in 53% of its postings). "
              "**Mobile app development** has little support (React Native 54, Flutter 42, Android 109)."))

    add(("h1", "7. Recommendations"))
    add(("numbered", [
        "Adopt the six paths, keeping the required core common to all and branching only at electives and the certificate.",
        "Keep the Microsoft productivity courses: the demand for them is real but unstated, so learners will not see it in "
        "job ads.",
        "Add or source an Azure and a SQL/database course before further niche certificates; together they meet more "
        "demand than ServiceNow, Workday and mobile development combined.",
        "Move the two creativity courses and Microsoft Teams to optional enrichment, outside any path.",
        "Treat the Salesforce Developer Academy as the developer route only; most Salesforce demand is in sales and "
        "marketing roles, which need a user or administrator course.",
        "Resolve the tier placement conflicts between the *Courses List* and *Required* sheets.",
    ]))

    add(("h1", "8. Limitations"))
    add(("bullets", [
        "**One snapshot, no dates.** Demand is counted over all postings in the analysed export; it is not weighted toward "
        "the newest postings.",
        "**Postings, not jobs.** One employer can post many times; small countries and sectors are under-represented.",
        "**Titles and tags only.** No posting has a description, so soft skills and certifications are invisible except "
        "through O*NET ratings.",
        "**O*NET is a U.S. reference.** Importance ratings and In-Demand flags describe U.S. occupations.",
        "**Course content was not reviewed.** Grades rest on course titles and the workbook's descriptions; a course may "
        "teach more or less than its title says.",
        "**Thresholds are judgement.** The 700 / 150 and 3.5 / 3.0 cut-offs are fixed and stated so they can be changed; "
        "the underlying numbers are in the outputs.",
    ]))
    add(("h2", "Sources"))
    add(("bullets", [
        "Course Content/TEC_Courses_Workplan.xlsx — sheets *Courses List*, *Required*, *WP Carey Courses*.",
        "onet/REPORT.pdf — the O*NET mapping and its validation; onet/output/after/ (mapping, in-demand gap, O*NET ratings).",
        "onet/output/skill_tree/tree.csv — skills stated in postings; onet/output/learning_paths/paths.json — per-path counts.",
        "O*NET 31.0 Database, USDOL/ETA, CC BY 4.0 (USDOL/ETA has not approved, endorsed or tested these modifications).",
    ]))
    return B


if __name__ == "__main__":
    fig_architecture(); fig_demand(); fig_skills(); fig_scorecard(); fig_unstated(); fig_gaps()
    B = content()
    br.to_pdf(B, ROOT / "LEARNING_PATHS.pdf", title="Learning Paths", footer="Africa Skills Observatory · Learning Paths")
    (ROOT / "LEARNING_PATHS.md").write_text(br.to_md(B))
    print("wrote LEARNING_PATHS.pdf")
