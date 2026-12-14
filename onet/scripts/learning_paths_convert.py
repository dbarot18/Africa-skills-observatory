"""Convert the TEC course folders (~/Downloads/Tier 1/2/3 Courses) to plain text,
English only, for the course-content extraction and its quote checks.

Usage: python3 scripts/learning_paths_convert.py [OUT]   (default: data/course_text)
The converted text holds ASU course documents and stays out of git (.gitignore).
"""
import re, subprocess, sys, json
from pathlib import Path
SRC = Path("/Users/adisheshravishankar/Downloads")
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "data" / "course_text"
FOLDERS = ["Tier 1 Courses", "Tier 2 Courses", "Tier 3 Courses "]
SKIP = re.compile(r"(^|/)(FR[ -]|French|To Be Translated|Translated Text)|\.fr\.srt$|/H5Ps? |optimized|FlightDelays|eBayAuction|QA\.xlsx$|QA Reporting|Graphics|Images|Page Banners|Request to Whitelist", re.I)
index = []
for folder in FOLDERS:
    for f in sorted((SRC / folder).rglob("*")):
        if not f.is_file(): continue
        rel = f.relative_to(SRC).as_posix()
        ext = f.suffix.lower()
        if ext not in {".docx", ".pdf", ".pptx", ".xlsx", ".srt"} or SKIP.search(rel): continue
        if f.stat().st_size > 40_000_000: continue
        dst = OUT / (rel.replace(" /", "/") + ".txt")
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            if ext == ".docx":
                subprocess.run(["textutil", "-convert", "txt", "-output", str(dst), str(f)], check=True, capture_output=True)
            elif ext == ".pdf":
                subprocess.run(["pdftotext", "-layout", str(f), str(dst)], check=True, capture_output=True)
            elif ext == ".pptx":
                from pptx import Presentation
                p = Presentation(str(f)); lines = []
                for i, s in enumerate(p.slides, 1):
                    lines.append(f"--- slide {i}")
                    for sh in s.shapes:
                        if sh.has_text_frame: lines.append(sh.text_frame.text)
                dst.write_text("\n".join(lines))
            elif ext == ".xlsx":
                import openpyxl
                wb = openpyxl.load_workbook(str(f), read_only=True, data_only=True); lines = []
                for ws in wb.worksheets:
                    lines.append(f"=== sheet {ws.title}")
                    for r in ws.iter_rows(values_only=True):
                        if any(c is not None for c in r): lines.append(" | ".join("" if c is None else str(c) for c in r))
                dst.write_text("\n".join(lines))
            elif ext == ".srt":
                txt = f.read_text(errors="ignore")
                txt = re.sub(r"^\d+\s*$|^\d\d:\d\d:\d\d[,.]\d+ --> .*$", "", txt, flags=re.M)
                dst.write_text(re.sub(r"\n{2,}", "\n", txt).strip())
        except Exception as e:
            print("FAIL", rel, e); continue
        words = len(dst.read_text(errors="ignore").split())
        index.append({"src": rel, "txt": str(dst), "words": words})
json.dump(index, open(OUT / "index.json", "w"), indent=1)
print(len(index), "files,", sum(i["words"] for i in index), "words")