/**
 * The faculty page: the generated student page (public/learning-paths/index.html) with the
 * faculty layer (lib/learning-paths/faculty-ui/) injected, so faculty work on exactly the page
 * students see. Served only to a signed-in faculty session (app/learning-paths/faculty/route.ts);
 * nothing of the faculty layer is in public/.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const read = (p: string) => readFile(path.join(ROOT, p), "utf8");

export async function facultyPage(): Promise<string> {
  const [page, js, css] = await Promise.all([
    read("public/learning-paths/index.html"),
    read("lib/learning-paths/faculty-ui/faculty.js"),
    read("lib/learning-paths/faculty-ui/faculty.css"),
  ]);
  const at = page.indexOf("<script>");
  if (at < 0 || !page.includes("</head>")) throw new Error("the generated learning-paths page has an unexpected shape");
  const head = `<meta name="robots" content="noindex,nofollow">\n<style>\n${css}\n</style>\n</head>`;
  const boot = `<script>window.LP_MODE = "faculty";</script>\n<script>\n${js.replace(/<\/script/gi, "<\\/script")}\n</script>\n`;
  return (page.slice(0, at).replace("</head>", head).replace(/<title>[^<]*<\/title>/, "<title>Faculty mode · TEC Learning Paths</title>") + boot + page.slice(at));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** The sign-in page, in the student page's own style. */
export function loginPage(message = ""): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Faculty sign-in · TEC Learning Paths</title>
<style>
:root{--gold:#FFC627;--orange:#FF671B;--maroon:#8C1D40;--green:#0F2A23;--mint:#CAE0D9;--ink:#191919;--ink-2:#484848;--muted:#747474;--line:#D0D0D0;--line-2:#E8E8E8;--bg:#FFFFFF;
  --font:"AYCE Mark Pro","Mark Pro","FF Mark Pro",Figtree,Arial,Helvetica,sans-serif;color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/24px var(--font);-webkit-font-smoothing:antialiased}
.top{border-bottom:1px solid var(--line-2)}
.container{max-width:1200px;margin:0 auto;padding:0 16px}
.top .container{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:72px}
.brand{display:flex;align-items:center;gap:14px;text-decoration:none;color:inherit}
.brand .mark{font:700 22px/1 var(--font);letter-spacing:-.03em;color:var(--maroon)}
.brand .mark span{color:var(--ink)}
.brand .div{width:1px;height:30px;background:var(--line)}
.brand .sub{font:500 14px/1.2 var(--font);color:var(--ink-2)}
.pill{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:999px;font:700 14px/1.1 var(--font);padding:12px 20px;white-space:nowrap}
.pill.gold{background:var(--gold);color:var(--ink)}
.pill.gold:hover{background:#ffd457}
.pill.line{border:1px solid var(--orange);color:var(--ink);background:var(--bg)}
.pill:focus-visible{outline:2px solid var(--orange);outline-offset:3px}
.pill[disabled]{opacity:.45;cursor:default}
.hero{background:radial-gradient(900px 600px at 30% 30%,#18362f 0%,var(--green) 70%);color:#fff;padding:56px 0 64px}
.card{max-width:440px;background:#fff;color:var(--ink);border-radius:8px;padding:28px;box-shadow:0 12px 40px rgba(0,0,0,.3)}
.kicker{font:700 12px/1 var(--font);letter-spacing:.08em;text-transform:uppercase;color:var(--maroon)}
h1{margin:10px 0 8px;font:700 26px/1.2 var(--font)}
p{margin:0 0 18px;color:var(--ink-2);font-size:15px}
label{display:block;font:600 14px/1.2 var(--font);margin:14px 0 6px}
label small{font-weight:500;color:var(--muted)}
input{width:100%;font:400 16px/24px var(--font);padding:10px 12px;border:1px solid var(--line);border-radius:6px}
input:focus{outline:2px solid var(--gold);outline-offset:1px;border-color:var(--gold)}
.row{display:flex;gap:12px;align-items:center;margin-top:22px}
.err{margin-top:14px;padding:10px 12px;border-left:4px solid var(--maroon);background:#fbeef2;font-size:14px;display:none}
.err.on{display:block}
.hero .note{margin-top:18px;max-width:560px;color:var(--mint);font-size:14px}
</style>
</head>
<body>
<header class="top"><div class="container">
  <a class="brand" href="/learning-paths"><span class="mark">AYCE <span>Digital</span></span><span class="div"></span><span class="sub">TEC Learning Paths · Faculty</span></a>
  <a class="pill line" href="/learning-paths">Student view</a>
</div></header>
<section class="hero"><div class="container">
  <form class="card" id="f" autocomplete="on">
    <div class="kicker">Faculty mode</div>
    <h1>Sign in to review the learning paths</h1>
    <p>Changes stay in a faculty draft until faculty approve a version for students.</p>
    <label for="u">Username</label><input id="u" name="username" autocomplete="username" required>
    <label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required>
    <label for="nm">Your name <small>(recorded on the changes you make; the account is shared)</small></label><input id="nm" name="name" autocomplete="name" maxlength="60">
    <div class="row"><button class="pill gold" id="go" type="submit">Sign in</button></div>
    <div class="err${message ? " on" : ""}" id="err" role="alert">${esc(message)}</div>
  </form>
  <p class="note">Sessions last 12 hours. Five wrong attempts in a minute pause sign-in for that minute.</p>
</div></section>
<script>
const f = document.getElementById("f"), err = document.getElementById("err"), go = document.getElementById("go");
try { const n = localStorage.getItem("lp-faculty-name"); if (n) document.getElementById("nm").value = n; } catch (e) {}
f.addEventListener("submit", async (e) => {
  e.preventDefault(); go.disabled = true; err.classList.remove("on");
  const name = document.getElementById("nm").value.trim();
  try {
    const r = await fetch("/api/learning-paths/faculty/session", {method: "POST", headers: {"content-type": "application/json"},
      body: JSON.stringify({username: document.getElementById("u").value, password: document.getElementById("pw").value, name})});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Sign-in failed (" + r.status + ")");
    try { localStorage.setItem("lp-faculty-name", name); } catch (e) {}
    location.replace("/learning-paths/faculty");
  } catch (x) { err.textContent = x.message; err.classList.add("on"); go.disabled = false; document.getElementById("pw").select(); }
});
</script>
</body>
</html>`;
}
