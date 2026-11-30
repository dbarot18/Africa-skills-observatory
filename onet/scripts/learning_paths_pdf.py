"""LEARNING_PATHS.pdf = the learning-paths web page, printed.

Opens output/learning_paths/learning_paths_print.html (written by
learning_paths_page.py: the same page with every path expanded) in Chrome and
prints it, so the PDF carries exactly the page's graphics. Scale 0.7 fits one
path per A4 page.
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta"
SRC = ROOT / "output" / "learning_paths" / "learning_paths_print.html"

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=CHROME)
    page = browser.new_page()
    page.goto(SRC.as_uri(), wait_until="networkidle")
    page.wait_for_timeout(1500)          # web fonts
    page.pdf(path=str(ROOT / "LEARNING_PATHS.pdf"), format="A4", print_background=True, scale=0.7,
             margin={"top": "11mm", "bottom": "12mm", "left": "10mm", "right": "10mm"})
    browser.close()
print("wrote LEARNING_PATHS.pdf")
