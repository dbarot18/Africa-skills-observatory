/* Faculty mode for the TEC learning paths.
 *
 * Injected into the generated student page for a signed-in faculty session (lib/learning-paths/faculty-page.ts),
 * so faculty review exactly what students see. It works like a git repository:
 *   - the map shows the DRAFT; every change (by hand, by the assistant, from an uploaded course structure or a new
 *     path) is first a PROPOSAL, previewed on the map with its effects computed by the server;
 *   - "Approve change" commits a proposal to the draft; "Approve for students" publishes a draft version;
 *   - students see only the version faculty approved (/api/learning-paths/published).
 * Uses only the page's own components (window.LP): pills, notes, the details panel and the dialog.
 * Every figure shown comes from the faculty API; nothing here computes a relevance or a count.
 */
(function () {
  "use strict";
  const API = "/api/learning-paths/faculty";
  let LP = null;          // the page (window.LP)
  let S = null;           // GET state: the draft, what students see, pending proposals
  let LOAD_ERROR = null;
  let VIEW = null;        // null: the draft · {kind: "proposal", p} · {kind: "version", v}
  let FOCUS = null;       // the path selected on the map (the assistant's focus)
  let panelSeq = 0;
  const SIG = new Map();  // `${versionId}|${pathKey}` → signals
  let ALL = null;         // all-paths signals of the draft
  const CHAT = [];        // {role, content} turns sent to the assistant as history
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fmt = n => n == null ? "—" : Number(n).toLocaleString("en-US");
  const pc = (x, d = 1) => x == null ? "—" : (Math.round(x * 100 * 10 ** d) / 10 ** d).toFixed(d).replace(/\.0+$/, "") + "%";
  const day = iso => { try { return new Date(iso).toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric"}); } catch { return iso || ""; } };
  const stamp = iso => { try { return new Date(iso).toLocaleString("en-GB", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}); } catch { return iso || ""; } };
  const month = m => { const [y, mo] = String(m).split("-"); return new Date(Date.UTC(+y, +mo - 1, 1)).toLocaleDateString("en-GB", {month: "short", year: "2-digit", timeZone: "UTC"}); };
  const secs = ms => ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${String(Math.round(ms / 1000) % 60).padStart(2, "0")} s`;
  const TIERNAME = t => t === "0" ? "Start here" : `Tier ${t}`;
  const SOURCE = {editor: "edited by hand", assistant: "the assistant", upload: "a course upload", restore: "a restore", baseline: "the generated paths"};

  /* ---------- API ---------- */
  async function api(path, opt = {}) {
    const init = {method: opt.method || (opt.body !== undefined ? "POST" : "GET"), headers: {accept: "application/json"}, cache: "no-store", credentials: "same-origin"};
    if (opt.body instanceof FormData) init.body = opt.body;
    else if (opt.body !== undefined) { init.body = JSON.stringify(opt.body); init.headers["content-type"] = "application/json"; }
    let r;
    try { r = await fetch(API + path, init); } catch { throw new Error("The server could not be reached. Check that the dashboard is running."); }
    let j = null; try { j = await r.json(); } catch { j = null; }
    if (r.status === 401) { toast("Your faculty session has ended. Sign in again.", true); setTimeout(() => { location.href = "/learning-paths/faculty"; }, 1500); }
    if (!r.ok && !(opt.ok || []).includes(r.status)) { const e = new Error((j && j.error) || `The server answered ${r.status}.`); e.status = r.status; e.detail = j && j.detail; throw e; }
    return Object.assign(j || {}, {_status: r.status});
  }
  async function waitJob(id, onTick) {
    for (let i = 0; ; i++) {
      const j = await api(`/jobs/${id}`);
      if (onTick) onTick(j);
      if (j.status === "done") return j.result;
      if (j.status === "failed") throw new Error(j.error || "The job failed.");
      await sleep(j.kind === "assistant" ? 2500 : 1500);
    }
  }

  /* ---------- small UI pieces ---------- */
  function toast(msg, err) {
    document.querySelectorAll(".ftoast").forEach(t => t.remove());
    const t = document.createElement("div");
    t.className = "ftoast" + (err ? " err" : ""); t.setAttribute("role", err ? "alert" : "status"); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), err ? 9000 : 5000);
  }
  /* A dialog in the page's style (the substitution dialog's frame). Buttons with data-a call actions[name](dialog, button). */
  function dialog({kicker, title, body, foot = "", actions = {}, wide = false, onOpen = null}) {
    const d = document.createElement("dialog");
    d.className = "sd fd"; if (wide) d.style.maxWidth = "980px";
    d.setAttribute("aria-label", title);
    d.innerHTML = `<form method="dialog"><div class="sd-head"><div><span class="kicker">${kicker}</span><h3>${esc(title)}</h3></div><button class="sd-x" value="cancel" aria-label="Close">×</button></div>
      <div class="fd-body">${body}</div>${foot ? `<div class="sd-foot">${foot}</div>` : ""}</form>`;
    d.addEventListener("click", e => {
      const b = e.target.closest("[data-a]"); if (!b || !d.contains(b)) return;
      e.preventDefault();
      const f = actions[b.dataset.a]; if (f) Promise.resolve(f(d, b)).catch(err => fail(d, err));
    });
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    if (onOpen) onOpen(d);
    return d;
  }
  function fail(d, err) {
    const box = d && d.querySelector(".fd-err");
    if (box) { box.textContent = err.message || String(err); box.hidden = false; } else toast(err.message || String(err), true);
    if (d) d.querySelectorAll("[data-a]").forEach(b => { if (b.dataset.busy) { b.disabled = false; delete b.dataset.busy; } });
  }
  function busy(b, on) { if (!b) return; if (on) { b.dataset.busy = "1"; b.disabled = true; } else { delete b.dataset.busy; b.disabled = false; } }
  function progressHtml(label) {
    return `<div class="fd-progress"><div class="fx-busy" data-stage>${esc(label)}</div><div class="fd-bar indef"><i></i></div><div class="fx-busy" data-elapsed></div></div>`;
  }
  function tickProgress(host, j) {
    if (!host) return;
    const st = host.querySelector("[data-stage]"), el = host.querySelector("[data-elapsed]"), bar = host.querySelector(".fd-bar");
    if (st && j.stage) st.textContent = j.stage;
    if (el) el.textContent = `Elapsed ${secs(j.elapsedMs || 0)}`;
    if (bar && j.total) { bar.classList.remove("indef"); bar.querySelector("i").style.width = Math.round(100 * (j.done || 0) / j.total) + "%"; }
  }

  /* ---------- state ---------- */
  async function load(lp) {
    LP = lp;
    try {
      S = await api("/state");
      LP.applyContent(S.draft.content);
      LP.setVersion(S.draft.version);
    } catch (e) { LOAD_ERROR = e.message; }
  }
  async function refresh(message) {
    S = await api("/state");
    SIG.clear(); ALL = null;
    VIEW = null; LP.setPreview(null);
    LP.applyContent(S.draft.content); LP.setVersion(S.draft.version);
    LP.rebuild(); LP.loadLive();
    renderBar(); renderBand();
    if (message) toast(message);
  }

  /* ---------- the faculty bar ---------- */
  let bar = null;
  function renderBar() {
    if (!bar) return;
    if (LOAD_ERROR || !S) {
      bar.innerHTML = `<div class="container fbar-in"><div class="fb-state"><span class="fb-kicker">Faculty mode</span><span class="fb-line">The faculty data could not be loaded: ${esc(LOAD_ERROR || "unknown error")}</span><span class="fb-line2">The map shows the generated paths. Reload the page to try again.</span></div>
        <div class="fb-acts"><button class="pill small" type="button" data-act="signout">Sign out</button></div></div><div class="fb-band" hidden></div>`;
      return;
    }
    const d = S.draft.version, p = S.published, n = S.changesSincePublished.length, pend = S.pending.length;
    const same = d.id === p.version.id;
    bar.querySelector(".fbar-in").innerHTML = `
      <div class="fb-state" title="Students see v${p.version.number}${p.approvedAt ? `, approved ${day(p.approvedAt)}${p.approvedBy ? ` by ${esc(p.approvedBy)}` : ""}` : ""}">
        <span class="fb-kicker">Faculty mode · ${esc(S.me.name)}</span>
        <span class="fb-line"><b>Draft v${d.number}</b> · ${same ? `<span class="dim">the version students see</span>` : `${n} change${n === 1 ? "" : "s"} not yet approved <span class="dim">· students see v${p.version.number}${p.approvedAt ? ` (${day(p.approvedAt)})` : ""}</span>`}${S.validation.errors.length ? ` · <b>${S.validation.errors.length} rule error${S.validation.errors.length > 1 ? "s" : ""}</b>` : ""}</span>
      </div>
      <div class="fb-acts">
        <button class="pill small gold" type="button" data-act="review" ${same ? "disabled" : ""}>Review & approve</button>
        <button class="pill small" type="button" data-act="proposals">Proposals <span class="fb-count ${pend ? "" : "zero"}">${pend}</span></button>
        <button class="pill small" type="button" data-act="assistant" ${S.assistant.configured ? "" : "disabled title=\"The assistant is not configured on this server\""}>Assistant</button>
        <button class="pill small" type="button" data-act="upload">Upload course</button>
        <button class="pill small" type="button" data-act="addpath">Add path</button>
        <button class="pill small" type="button" data-act="history">History</button>
        <button class="pill small" type="button" data-act="csv">Download CSV</button>
        <button class="pill small" type="button" data-act="signout">Sign out</button>
      </div>`;
  }
  function renderBand() {
    const band = bar && bar.querySelector(".fb-band"); if (!band) return;
    if (!VIEW) { band.hidden = true; band.innerHTML = ""; positionBar(); return; }
    band.hidden = false;
    if (VIEW.kind === "proposal") {
      const p = VIEW.p, stale = S && p.baseId !== S.draft.version.id;
      band.innerHTML = `<div class="container"><div class="fb-sum">
          <span title="${esc(p.summary)}"><b>Proposed change</b> · ${esc(p.summary)} · ${esc(SOURCE[p.source] || p.source)}, ${esc(p.author)}${stale ? ` · <b>made on draft v${p.baseNumber}; the draft has changed since</b>` : ""}</span>
          <span class="fb-legend"><span><i class="k-add"></i>Proposed</span><span><i class="k-move"></i>Moved or new role</span><span><i class="k-rem"></i>Proposed removal</span><span>Nothing changes until you approve.</span></span></div>
        <div class="fb-acts"><button class="pill small" type="button" data-act="details">Details</button>
          ${stale ? `<button class="pill small gold" type="button" data-act="rebase">Re-apply to the current draft</button>` : `<button class="pill small gold" type="button" data-act="approve" ${p.warnings && p.warnings.errors.length ? "disabled" : ""}>Approve change</button>`}
          <button class="pill small" type="button" data-act="reject">Reject</button><button class="pill small" type="button" data-act="back">Back to the draft</button></div></div>`;
    } else {
      const v = VIEW.v, isPub = S && v.id === S.published.version.id;
      band.innerHTML = `<div class="container"><span class="fb-sum"><span><b>Viewing version v${v.number}</b> (read-only) · ${esc(v.message)} · ${esc(v.author)}, ${stamp(v.createdAt)}${isPub ? " · <b>students see this version</b>" : ""}</span></span>
        <div class="fb-acts"><button class="pill small" type="button" data-act="vcompare">Compare with the draft</button>
          ${S && v.id !== S.draft.version.id ? `<button class="pill small gold" type="button" data-act="vrestore">Restore as the draft</button>` : ""}
          <button class="pill small" type="button" data-act="back">Back to the draft</button></div></div>`;
    }
    positionBar();
  }
  function positionBar() {
    const top = document.querySelector("header.top");
    if (bar && top) bar.style.top = top.offsetHeight + "px";
  }

  /* ---------- previewing on the map ---------- */
  function lcs(a, b) {
    const m = a.length, n = b.length, d = Array.from({length: m + 1}, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
    const out = new Set();
    for (let i = 0, j = 0; i < m && j < n;) { if (a[i] === b[j]) { out.add(a[i]); i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++; }
    return out;
  }
  /* What the map marks: added and moved courses, removed ones as ghosts, and new paths. */
  function marksOf(before, after) {
    const B = Object.fromEntries(before.paths.map(p => [p.key, p]));
    const added = new Set(), moved = new Set(), removed = {}, newPaths = new Set();
    for (const a of after.paths) {
      const b = B[a.key];
      if (!b) { newPaths.add(a.key); continue; }
      for (const t of LP.TIERS) {
        const bp = b.picks[t] || [], ap = a.picks[t] || [];
        const bn = bp.map(x => x[0]), an = ap.map(x => x[0]);
        const kept = lcs(bn.filter(n => an.includes(n)), an.filter(n => bn.includes(n)));
        for (const [n, r] of ap) {
          const j = bn.indexOf(n);
          if (j < 0) added.add(`${a.key}|${t}|${n}`);
          else if (!kept.has(n) || bp[j][1] !== r) moved.add(`${a.key}|${t}|${n}`);
        }
        const gone = bp.filter(([n]) => !an.includes(n));
        if (gone.length) (removed[a.key] = removed[a.key] || {})[t] = gone;
      }
    }
    return {added, moved, removed, newPaths};
  }
  function touchedPaths(before, after) {
    const B = Object.fromEntries(before.paths.map(p => [p.key, JSON.stringify(p)]));
    return after.paths.filter(p => B[p.key] !== JSON.stringify(p)).map(p => p.key);
  }
  async function previewProposal(p) {
    if (!p.after) p = await api(`/proposals/${p.id}`);
    if (!p.after) throw new Error("This proposal can no longer be applied to its draft.");
    closeDrawer();   // the preview needs the whole map and the band's Approve / Reject; the conversation stays in the drawer
    VIEW = {kind: "proposal", p};
    LP.applyContent(p.after);
    LP.setPreview(marksOf(S.draft.content, p.after));
    LP.rebuild();
    renderBand();
    const keys = touchedPaths(S.draft.content, p.after);
    if (keys.length && LP.byKey[keys[0]]) {
      LP.openPath(keys[0]);
      // open the tiers the change touches, so the marks are visible
      const m = marksOf(S.draft.content, p.after), map = LP.map;
      for (const t of LP.TIERS) {
        const touched = [...m.added, ...m.moved].some(x => x.startsWith(`${keys[0]}|${t}|`)) || (m.removed[keys[0]] && m.removed[keys[0]][t]);
        const node = map.byId.get(`t:${keys[0]}:${t}`); if (node && touched) node.open = true;
      }
      map.update(true);
    }
    document.getElementById("paths").scrollIntoView({behavior: "smooth", block: "start"});
  }
  async function viewVersion(id) {
    const r = await api(`/versions/${id}`);
    const v = {...r.version, content: r.content};
    VIEW = {kind: "version", v};
    LP.setPreview(null);
    LP.applyContent(v.content);
    LP.rebuild();
    renderBand();
    document.getElementById("paths").scrollIntoView({behavior: "smooth", block: "start"});
  }
  function backToDraft() {
    VIEW = null; LP.setPreview(null);
    LP.applyContent(S.draft.content); LP.setVersion(S.draft.version);
    LP.rebuild(); renderBand();
  }

  /* ---------- proposals ---------- */
  async function propose(ops, summary, request) {
    if (VIEW) backToDraft();
    toast("Computing the change's effects…");
    const p = await api("/proposals", {body: {ops, summary, request: request || summary, baseId: S.draft.version.id}});
    S.pending.unshift({id: p.id, summary: p.summary, source: p.source, author: p.author, createdAt: p.createdAt, baseId: p.baseId, baseNumber: p.baseNumber});
    renderBar();
    await previewProposal(p);
    document.querySelectorAll(".ftoast").forEach(t => t.remove());
    if (p.warnings && p.warnings.errors.length) toast(`This change breaks ${p.warnings.errors.length} program rule${p.warnings.errors.length > 1 ? "s" : ""}: ${p.warnings.errors[0].message}`, true);
  }
  async function decide(p, action, d) {
    try {
      const r = await api(`/proposals/${p.id}`, {body: {action}});
      if (d) d.close();
      if (r.status === "rebased") { await refresh(); await previewProposal(r.proposal); toast("Re-applied to the current draft. Review it again before approving."); return; }
      await refresh(r.status === "approved" ? `Committed to the draft as v${r.version.number}. Students still see v${S ? S.published.version.number : "?"} until you approve for students.` : "Proposal rejected. The draft is unchanged.");
    } catch (e) {
      if (e.status === 409) { toast("The draft changed after this proposal was made. Use “Re-apply to the current draft”.", true); return; }
      throw e;
    }
  }
  function effectsHtml(p) {
    const e = p.effects || {}, w = p.warnings || {errors: [], warnings: []};
    const cov = c => c ? (c.pending ? "pending" : pc(c.value)) : "—";
    const CH = {"course-added": "added", "course-removed": "removed", "course-replaced": "replaces", "course-moved": "moved", "role-changed": "new role", "catalog-updated": "new course record"};
    const paths = (e.paths || []).map(x => `<div class="fd-card"><div><b>${esc(x.name)}</b> <span class="meta">skill coverage ${cov(x.coverageBefore)} → ${cov(x.coverageAfter)}</span></div>
      ${x.courses.length ? `<table class="fx-t"><thead><tr><th>Course</th><th>Change</th><th class="n">Relevance</th></tr></thead><tbody>${x.courses.map(c => `<tr><td>${esc(c.course)}${c.basis ? `<small>${esc(c.basis)}</small>` : ""}</td><td>${CH[c.change] || esc(c.change)}${c.replaces ? `<small>${esc(c.replaces)}${c.replacesScore != null ? `, relevance ${c.replacesScore.toFixed(2)}` : ""}</small>` : ""}</td><td class="n">${c.before != null ? `${c.before.toFixed(2)} → ` : ""}${c.score != null ? c.score.toFixed(2) : "—"}</td></tr>`).join("")}</tbody></table>` : ""}</div>`).join("");
    const counts = e.counts && e.counts.shifted.length ? `<div class="fd-card"><b>Live postings per path</b><table class="fx-t"><thead><tr><th>Path</th><th class="n">Now</th><th class="n">After</th></tr></thead><tbody>${e.counts.shifted.map(s => `<tr><td>${esc((LP.byKey[s.path] || {}).name || s.path)}</td><td class="n">${fmt(s.before)}</td><td class="n">${s.after == null ? "retired" : fmt(s.after)}</td></tr>`).join("")}</tbody></table><span class="meta">Postings in some path: ${fmt(e.counts.inPathsBefore)} → ${fmt(e.counts.inPathsAfter)}</span></div>` : "";
    const issues = (w.errors.length ? `<div class="note weak"><b>Breaks the program's rules, so it cannot be approved:</b><ul class="fx-tasks">${w.errors.map(i => `<li>${esc(i.message)}</li>`).join("")}</ul></div>` : "") +
      (w.warnings.length ? `<div class="note pend"><b>New warnings:</b><ul class="fx-tasks">${w.warnings.map(i => `<li>${esc(i.message)}</li>`).join("")}</ul></div>` : "");
    return `<ul class="fx-tasks">${(e.lines || []).map(l => `<li>${esc(l)}</li>`).join("")}</ul>${issues}${paths}${counts}`;
  }
  function proposalDialog(p) {
    const stale = p.baseId !== S.draft.version.id;
    dialog({
      kicker: `Proposed change · ${esc(SOURCE[p.source] || p.source)} · ${esc(p.author)} · ${stamp(p.createdAt)}`, title: p.summary, wide: true,
      body: `${p.request && p.request !== p.summary ? `<div class="fd-quote">Request: ${esc(p.request)}</div>` : ""}${effectsHtml(p)}
        ${p.evidenceIds && p.evidenceIds.length ? `<div class="meta">Evidence cited: ${p.evidenceIds.map(esc).join(", ")}</div>` : ""}
        ${stale ? `<div class="note pend">Made on draft v${p.baseNumber}; the draft is now v${S.draft.version.number}. Re-apply it to the current draft before approving.</div>` : ""}
        <div class="fx-err fd-err" hidden></div>`,
      foot: `<button class="pill line" type="button" data-a="reject">Reject</button>${VIEW && VIEW.kind === "proposal" && VIEW.p.id === p.id ? "" : `<button class="pill line" type="button" data-a="preview">Preview on the map</button>`}
        ${stale ? `<button class="pill gold" type="button" data-a="rebase">Re-apply to the current draft</button>` : `<button class="pill gold" type="button" data-a="approve" ${p.warnings && p.warnings.errors.length ? "disabled" : ""}>Approve change</button>`}`,
      actions: {
        reject: (d, b) => { busy(b, true); return decide(p, "reject", d); },
        approve: (d, b) => { busy(b, true); return decide(p, "approve", d); },
        rebase: (d, b) => { busy(b, true); return decide(p, "rebase", d); },
        preview: async d => { d.close(); await previewProposal(p); },
      },
    });
  }
  async function proposalsDialog() {
    const r = await api("/proposals?status=pending");
    const list = r.proposals || [];
    dialog({
      kicker: "Faculty · proposals", title: list.length ? `${list.length} change${list.length > 1 ? "s" : ""} waiting for approval` : "No changes waiting", wide: true,
      body: list.length ? `<p class="muted">Each proposal is a change to the draft, made by hand, by the assistant, from a course upload or as a new path. Preview it on the map, then approve it into the draft or reject it.</p>
        <div style="display:grid;gap:10px">${list.map((p, i) => `<div class="fd-card head"><div class="fd-chips"><span class="fd-chip ${p.source === "assistant" ? "y" : "g"}">${esc(SOURCE[p.source] || p.source)}</span><span class="fd-chip">${esc(p.author)}</span><span class="fd-chip">${stamp(p.createdAt)}</span>${p.baseId !== S.draft.version.id ? `<span class="fd-chip o">made on v${p.baseNumber}</span>` : ""}${p.warnings && p.warnings.errors.length ? `<span class="fd-chip o">breaks a rule</span>` : ""}</div>
          <b>${esc(p.summary)}</b><ul>${(p.effects.lines || []).slice(0, 5).map(l => `<li>${esc(l)}</li>`).join("")}${p.effects.lines.length > 5 ? `<li>and ${p.effects.lines.length - 5} more</li>` : ""}</ul>
          <div class="btnrow"><button class="pill line small" type="button" data-a="open" data-i="${i}">Details</button><button class="pill gold small" type="button" data-a="preview" data-i="${i}">Preview on the map</button></div></div>`).join("")}</div>`
        : `<p>Changes you make on the map, the assistant's suggestions, course uploads and new paths appear here for approval.</p>`,
      actions: {
        open: (d, b) => { d.close(); proposalDialog(list[+b.dataset.i]); },
        preview: async (d, b) => { d.close(); await previewProposal(list[+b.dataset.i]); },
      },
    });
  }

  /* ---------- review & approve for students ---------- */
  async function reviewDialog() {
    if (VIEW) backToDraft();
    const r = await api("/diff?from=published&to=draft");
    const v = r.validation, n = (r.lines || []).length;
    dialog({
      kicker: `Approve for students · draft v${r.to.number} against v${r.from.number}`, title: n ? `${n} change${n > 1 ? "s" : ""} since students' version` : "Nothing to approve", wide: true,
      body: `<p>Students now see <b>v${r.from.number}</b>. Approving publishes <b>draft v${r.to.number}</b> to the student page. Every earlier version stays in History and can be restored.</p>
        ${effectsHtml({effects: r, warnings: {errors: v.errors, warnings: []}})}
        ${v.warnings.length ? `<details><summary>${v.warnings.length} rule warning${v.warnings.length > 1 ? "s" : ""} in the draft (do not block approval)</summary><ul class="fx-tasks">${v.warnings.map(w => `<li>${esc(w.message)}</li>`).join("")}</ul></details>` : ""}
        <label class="fd-field"><span>Approval note</span><textarea id="fd-note" rows="3" maxlength="2000" placeholder="What changed and why, for the record">${esc(r.lines && r.lines.length ? r.lines.slice(0, 3).join("; ") : "")}</textarea><small>Recorded with the version, with your name (${esc(S.me.name)}) and the live job counts at this moment.</small></label>
        <div class="fx-err fd-err" hidden></div>`,
      foot: `<a class="pill line" href="${API}/export?version=draft&what=paths" download>Download the draft as CSV</a><button class="pill gold" type="button" data-a="publish" ${!n || v.errors.length ? "disabled" : ""}>Approve for students</button>`,
      actions: {
        publish: async (d, b) => {
          busy(b, true);
          const note = d.querySelector("#fd-note").value.trim();
          const out = await api("/publish", {body: {versionId: S.draft.version.id, note}});
          d.close();
          await refresh(`Approved. Students now see v${out.published.number}.`);
        },
      },
    });
  }

  /* ---------- history ---------- */
  async function historyDialog() {
    const h = await api("/versions");
    const vs = h.versions || [];
    dialog({
      kicker: "Faculty · history", title: `${vs.length} version${vs.length > 1 ? "s" : ""}`, wide: true,
      body: `<p class="muted">Every commit to the draft is a version. Any version can be viewed on the map, compared, restored as the draft (a new commit; nothing is lost) or approved for students.</p>
        <div style="display:grid;gap:10px">${vs.map((v, i) => {
          const head = v.id === h.draftId, pub = v.id === h.publishedId, last = v.approvals[v.approvals.length - 1];
          return `<div class="fd-card ${pub ? "pub" : head ? "head" : ""}">
            <div class="fd-chips"><span class="fd-chip">v${v.number}</span>${head ? `<span class="fd-chip y">draft</span>` : ""}${pub ? `<span class="fd-chip g">students see this</span>` : ""}${last ? `<span class="fd-chip">approved ${day(last.publishedAt)} by ${esc(last.approvedBy)}</span>` : ""}<span class="fd-chip">${esc(SOURCE[v.source] || v.source)}</span></div>
            <div><b>${esc(v.message)}</b> <span class="meta">${esc(v.author)} · ${stamp(v.createdAt)} · ${esc(v.id)}</span></div>
            ${v.changes.length ? `<ul>${v.changes.slice(0, 6).map(c => `<li>${esc(c)}</li>`).join("")}${v.changes.length > 6 ? `<li>and ${v.changes.length - 6} more</li>` : ""}</ul>` : ""}
            ${last && last.note ? `<div class="fd-quote">${esc(last.note)}</div>` : ""}
            <div class="btnrow"><button class="pill line small" type="button" data-a="view" data-i="${i}">View on the map</button>
              ${pub ? "" : `<button class="pill line small" type="button" data-a="compare" data-i="${i}">Compare with students' version</button>`}
              ${head ? "" : `<button class="pill line small" type="button" data-a="restore" data-i="${i}">Restore as the draft</button>`}
              ${pub ? "" : `<button class="pill gold small" type="button" data-a="publish" data-i="${i}">Approve for students</button>`}
              <a class="pill line small" href="${API}/export?version=${encodeURIComponent(v.id)}&what=paths" download>CSV</a></div></div>`;
        }).join("")}</div><div class="fx-err fd-err" hidden></div>`,
      actions: {
        view: async (d, b) => { d.close(); await viewVersion(vs[+b.dataset.i].id); },
        compare: async (d, b) => { d.close(); await compareDialog("published", vs[+b.dataset.i].id); },
        restore: async (d, b) => { busy(b, true); await restoreVersion(vs[+b.dataset.i]); d.close(); },
        publish: async (d, b) => {
          const v = vs[+b.dataset.i];
          if (!confirm(`Approve v${v.number} for students? The student page will show it.`)) return;
          busy(b, true);
          const out = await api("/publish", {body: {versionId: v.id, note: `Approved v${v.number} from History`}});
          d.close(); await refresh(`Approved. Students now see v${out.published.number}.`);
        },
      },
    });
  }
  async function restoreVersion(v) {
    const out = await api("/restore", {body: {versionId: v.id, baseId: S.draft.version.id}});
    await refresh(`Restored v${v.number} as draft v${out.version.number}. Students still see v${S.published.version.number}.`);
  }
  async function compareDialog(from, to) {
    const r = await api(`/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    dialog({kicker: `Compare v${r.from.number} → v${r.to.number}`, title: (r.lines || []).length ? `${r.lines.length} change${r.lines.length > 1 ? "s" : ""}` : "No differences", wide: true,
      body: effectsHtml({effects: r, warnings: {errors: r.validation.errors, warnings: []}})});
  }

  /* ---------- CSV ---------- */
  function csvDialog() {
    const link = (href, label, help) => `<div class="fd-card"><div><b>${label}</b></div><span class="meta">${help}</span><div class="btnrow"><a class="pill gold small" href="${API}/export?${href}" download>Download CSV</a></div></div>`;
    dialog({kicker: "Faculty · download", title: "CSV for other departments",
      body: `<p class="muted">UTF-8 CSV files that open in Excel. Each paths file has one row per course in each path: tier, role, relevance and its evidence, O*NET core-task fit, live postings and the path's skill coverage.</p>
        ${link("version=published&what=paths", `Paths students see (v${S.published.version.number})`, "The approved version, as published on the student page.")}
        ${link("version=draft&what=paths", `Paths in the draft (v${S.draft.version.number})`, "Includes changes not yet approved for students, and retired paths.")}
        ${link("what=changes", "Change log", "Every version: who changed what, when, and when it was approved for students.")}`});
  }

  /* ---------- editing from the details panel ---------- */
  function rolesFor(t, c) {
    const all = (S.program.roles[t] || []).filter(r => r !== "orientation");
    if (!c) return all;
    if (t === "3") return c.kind === "certificate" ? all.filter(r => r === "certificate" || r === "elective" || (r === "trending" && c.name === S.program.rules.trending)) : all.filter(r => r === "course" || r === "elective");
    return c.kind === "readiness" ? all.filter(r => r === "employability" || r === "readiness") : all.filter(r => r === "career" || r === "foundation" || r === "elective");
  }
  function candidates(p, t) {
    const inTier = new Set((LP.picksOf(p)[t] || []).map(x => x[0]));
    return LP.D.catalog.filter(c => String(c.tier) === t && (t === "3" ? (c.kind === "certificate" || c.kind === "t3course") : (c.kind === "course" || c.kind === "readiness")) && !inTier.has(c.name))
      .map(c => ({c, s: LP.score(p, c.name)})).sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name));
  }
  function addCourseDialog(p, t) {
    const pool = candidates(p, t);
    const d = dialog({
      kicker: `Add a course · ${TIERNAME(t)} · ${esc(p.name)}`, title: `Add a course to ${TIERNAME(t)}`, wide: true,
      body: `<p class="muted">Courses of this tier that are not in it yet, by relevance to ${esc(p.name)} (0–1). The change is a proposal: it shows on the map with its effect on skill coverage before you approve it.</p>
        <div class="fd-list" role="radiogroup" aria-label="Courses">${pool.map(({c, s}, i) => `<label class="fd-row" data-i="${i}"><input type="radio" name="c" value="${i}"><span>${esc(c.name)}<small>${esc(c.kind === "readiness" ? "Career readiness" : c.kind === "certificate" ? "Certificate program" : c.kind === "t3course" ? "Standalone Tier 3 course" : "Course")}${c.level ? " · " + esc(c.level) : ""}${c.uploaded ? " · uploaded by faculty" : ""} · ${esc(LP.basis(p, c.name) || "")}</small></span><span class="num">${s.toFixed(2)}</span></label>`).join("") || `<p>Every course of this tier is already in it.</p>`}</div>
        <label class="fd-field"><span>Role in the path</span><select id="fd-role"></select></label><div class="fx-err fd-err" hidden></div>`,
      foot: `<button class="pill line" value="cancel">Cancel</button><button class="pill gold" type="button" data-a="go" disabled>Propose this addition</button>`,
      actions: {go: async (dd, b) => {
        const sel = dd.querySelector("input[name=c]:checked"); if (!sel) return;
        busy(b, true);
        const c = pool[+sel.value].c, role = dd.querySelector("#fd-role").value;
        dd.close();
        await propose([{op: "add", path: p.key, tier: t, course: c.name, role}], `Add ${c.name} to ${p.name}, ${TIERNAME(t)} (${role})`);
      }},
    });
    d.querySelectorAll("input[name=c]").forEach(inp => inp.addEventListener("change", () => {
      d.querySelectorAll(".fd-row").forEach(r => r.classList.toggle("on", r.dataset.i === inp.value));
      const c = pool[+inp.value].c, roles = rolesFor(t, c);
      d.querySelector("#fd-role").innerHTML = roles.map(r => `<option value="${r}">${esc(LP.ROLE[r] || r)}</option>`).join("");
      d.querySelector("[data-a=go]").disabled = !roles.length;
    }));
  }
  function editTextDialog(p) {
    const f = (k, label, rows, help) => `<label class="fd-field"><span>${label}</span>${rows ? `<textarea id="fd-${k}" rows="${rows}" maxlength="1200">${esc(p[k])}</textarea>` : `<input type="text" id="fd-${k}" maxlength="120" value="${esc(p[k])}">`}${help ? `<small>${help}</small>` : ""}</label>`;
    dialog({
      kicker: `Edit · ${esc(p.name)}`, title: "Name and texts",
      body: `${f("name", "Path name", 0)}${f("short", "Short label", 0, "Used where space is tight.")}${f("why", "Why this path", 4, "Shown to students under the path.")}${f("gap", "Identified catalogue gap", 3, "What the catalogue does not cover for this career.")}<div class="fx-err fd-err" hidden></div>`,
      foot: `<button class="pill line" value="cancel">Cancel</button><button class="pill gold" type="button" data-a="go">Propose these edits</button>`,
      actions: {go: async (d, b) => {
        const ops = [];
        for (const k of ["name", "short", "why", "gap"]) { const v = d.querySelector(`#fd-${k}`).value.trim(); if (v !== String(p[k] || "").trim()) ops.push({op: "edit", path: p.key, field: k, value: v}); }
        if (!ops.length) { d.close(); return; }
        busy(b, true); d.close();
        await propose(ops, `Edit ${ops.map(o => o.field).join(", ")} of ${p.name}`);
      }},
    });
  }
  function onSubstitute({path, tier, from, to}) {
    const p = LP.byKey[path];
    propose([{op: "replace", path, tier, from, to}], `Replace ${from} with ${to} in ${p ? p.name : path}, ${TIERNAME(tier)}`).catch(e => toast(e.message, true));
  }

  /* ---------- live evidence in the details panel ---------- */
  async function signals(key) {
    const vid = S.draft.version.id, k = `${vid}|${key}`;
    if (!SIG.has(k)) SIG.set(k, api(`/signals?path=${encodeURIComponent(key)}`).catch(e => { SIG.delete(k); throw e; }));
    return SIG.get(k);
  }
  const TAGCLS = {registry_verified: "ok", verified_evidence: "ok", risk_flagged: "warn"};
  const TAGNAME = {registry_verified: "registry verified", verified_evidence: "verified", partial_evidence: "partial evidence", risk_flagged: "with risk signals to review",
    unresolved: "unresolved", blocked: "could not be looked up", not_researched: "not yet researched", none: "with no employer named"};
  /* Is an O*NET tool named among this path's live posting skills? ("Microsoft Power BI" ~ "Power BI") */
  function namedIn(tool, skills) {
    const x = tool.toLowerCase().replace(/ software$/, "").replace(/^microsoft /, "");
    return skills.some(k => { const w = k.name.toLowerCase(); return w.length > 1 && (x === w || x.includes(w) && w.length >= 3 || w.includes(x) && x.length >= 3); });
  }
  function signalsHtml(r) {
    const s = r.path, P = s.postings, max = Math.max(...s.trend.map(t => t.share), 0.0001);
    const alerts = s.alerts.length ? `<div class="fx-alerts">${s.alerts.map(a => `<div class="note ${a.level === "warn" ? "weak" : "pend"}">${esc(a.message)}</div>`).join("")}</div>` : "";
    const delta = P.atApproval != null ? P.now - P.atApproval : null;
    return `${r.stale ? `<div class="note pend">${esc(r.stale)}</div>` : ""}${alerts}
      <div class="fx-kpis">
        <div><b>${fmt(P.now)}</b><span>postings now (${pc(P.shareNow)} of all)</span></div>
        <div><b>${P.atApproval != null ? fmt(P.atApproval) : "—"}</b><span>at the last approval${delta != null && delta !== 0 ? ` (${delta > 0 ? "+" : "−"}${fmt(Math.abs(delta))} since)` : ""}${P.approvalBasis ? `<br>${esc(P.approvalBasis)}` : ""}</span></div>
        <div><b>${pc(s.employers.verifiedShare)}</b><span>of postings from verified employers</span></div>
      </div>
      ${s.trend.length ? `<div><div class="fx-sub">Share of all postings, by month</div><div class="fx-trend" role="img" aria-label="${esc(s.trend.map(t => `${month(t.month)} ${pc(t.share)}`).join(", "))}">${s.trend.map(t => `<div><b>${pc(t.share)}</b><i style="height:${Math.max(2, Math.round(58 * t.share / max))}px"></i>${month(t.month)}</div>`).join("")}</div></div>` : ""}
      ${s.skills.length ? `<div><div class="fx-sub">Skills in this path's live postings</div><table class="fx-t"><thead><tr><th>Skill</th><th class="n">Postings</th><th>Taught by the core path</th></tr></thead><tbody>${s.skills.slice(0, 10).map(k => `<tr><td>${esc(k.name)}${k.note ? `<small>${esc(k.note)}</small>` : ""}</td><td class="n">${pc(k.share)}</td><td class="${k.taught ? "yes" : "no"}">${k.taught ? "Yes" : "No"}</td></tr>`).join("")}</tbody></table><span class="fx-src">ESCO skills from posting titles and listed technologies; there is no description text, so soft skills are not measured.</span></div>` : ""}
      ${s.occupations.length ? `<div><div class="fx-sub">Occupations (O*NET 31.0)</div><table class="fx-t"><thead><tr><th>Occupation</th><th class="n">Job Zone</th><th class="n">Postings</th></tr></thead><tbody>${s.occupations.map(o => `<tr><td>${esc(o.title)}<small>${esc(o.code)}</small></td><td class="n">${o.jz != null ? o.jz : "—"}</td><td class="n">${fmt(o.postings)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${s.employers.available ? `<div><div class="fx-sub">Employers (verification pipeline)</div><p class="muted">${fmt(s.employers.distinct)} employers. Postings: ${Object.entries(s.employers.postingsByTag).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${fmt(n)} ${esc(TAGNAME[t] || t.replace(/_/g, " "))}`).join(" · ")}.</p>
        <table class="fx-t"><thead><tr><th>Employer</th><th class="n">Postings</th><th>Status</th></tr></thead><tbody>${s.employers.top.slice(0, 8).map(e => `<tr><td>${esc(e.name)}<small>${esc(e.country || "")}${e.aggregator ? " · job board, not an employer" : ""}</small></td><td class="n">${fmt(e.postings)}</td><td><span class="fx-tag ${TAGCLS[e.tag] || ""}">${esc(e.label)}</span></td></tr>`).join("")}</tbody></table>
        <span class="fx-src">“Not yet researched” means unknown, not unverified. “Risk flagged” needs human review; it does not mean fraud.</span></div>` : `<div class="note gap">Employer verification is not in this database.</div>`}
      ${s.onet.length ? `<div><div class="fx-sub">O*NET core tasks and hot technologies</div>${s.onet.slice(0, 2).map(o => `<div style="margin-top:6px"><b style="font-size:13.5px">${esc(o.title)}</b> <span class="fx-src">${esc(o.code)}${o.jz != null ? ` · Job Zone ${o.jz}` : ""}</span><ul class="fx-tasks">${o.tasks.slice(0, 4).map(([imp, t]) => `<li>${esc(t)} <span class="fx-src">importance ${Math.round(imp)} of 100</span></li>`).join("")}</ul>${o.hot.length ? `<div class="fx-src" style="margin-top:6px">${o.hotTotal} Hot Technology tools, ${o.hotInDemand} also In Demand (shown first). Green: named in this path's live postings.</div><div class="fx-tags" style="margin-top:4px">${o.hot.map(x => `<span class="fx-tag ${namedIn(x, s.skills) ? "ok" : ""}">${esc(x.replace(/ software$/, ""))}</span>`).join("")}${o.hotTotal > o.hot.length ? `<span class="fx-tag">+${o.hotTotal - o.hot.length} more</span>` : ""}</div>` : ""}</div>`).join("")}<span class="fx-src">O*NET informs the relevance scores; it is not shown to students as courses.</span></div>` : ""}`;
  }
  async function allSignals() {
    const vid = S.draft.version.id;
    if (!ALL || ALL.vid !== vid) ALL = {vid, p: api("/signals").catch(e => { ALL = null; throw e; })};
    return ALL.p;
  }
  function overviewHtml(r, area) {
    const ps = r.paths.filter(p => !area || p.area === area);
    return `${r.stale ? `<div class="note pend">${esc(r.stale)}</div>` : ""}<table class="fx-t"><thead><tr><th>Path</th><th class="n">Postings now</th><th class="n">At approval</th><th class="n">Coverage</th><th class="n">Alerts</th></tr></thead><tbody>${ps.map(p => {
      const a = p.postings.atApproval, d = a != null ? p.postings.now - a : null;
      return `<tr><td><button class="linkish" type="button" data-fx="open" data-key="${esc(p.key)}">${esc(p.name)}</button></td><td class="n">${fmt(p.postings.now)}</td><td class="n">${a != null ? fmt(a) : "—"}${d ? `<small>${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}</small>` : ""}</td><td class="n">${p.coverage.pending ? "pending" : pc(p.coverage.value, 0)}</td><td class="n">${p.alerts.length ? `<span class="no">${p.alerts.length}</span>` : "0"}</td></tr>`;
    }).join("")}</tbody></table><span class="fx-src">Postings from the dashboard now, against the counts recorded when students' version was approved.</span>`;
  }

  /* The details panel: after the page renders a node's panel, faculty sections are added below it. */
  function panel(n, {pb}) {
    if (!S) return;
    const seq = ++panelSeq, d = n.data || {};
    if (d.path) FOCUS = d.path;
    updateFocus();
    const readOnly = !!VIEW;
    const sub = document.getElementById("subst");
    if (sub) { if (readOnly) sub.remove(); else sub.textContent = "Propose a replacement"; }
    const sec = document.createElement("section");
    sec.className = "fx"; sec.setAttribute("aria-label", "Faculty");
    const lock = readOnly ? `<p class="muted">${VIEW.kind === "proposal" ? "Previewing a proposal." : "Viewing an earlier version."} Return to the draft to make changes.</p>` : "";
    if (d.root || d.area) {
      sec.innerHTML = `<div class="fx-h"><span class="kicker">Faculty · demand since approval</span><span class="fx-src">dashboard postings, live</span></div><div data-sig class="fx-busy">Loading live signals…</div>`;
      pb.appendChild(sec);
      allSignals().then(r => { if (seq === panelSeq) sec.querySelector("[data-sig]").outerHTML = overviewHtml(r, d.area); })
        .catch(e => { if (seq === panelSeq) sec.querySelector("[data-sig]").outerHTML = `<div class="fx-err">${esc(e.message)}</div>`; });
      return;
    }
    const p = d.path && LP.byKey[d.path]; if (!p) return;
    if (n.kind === "path") {
      const retired = p.status === "retired", inDraft = S.draft.content.paths.some(x => x.key === p.key);
      sec.innerHTML = `<div class="fx-h"><span class="kicker">Faculty · change this path</span></div>${lock}
        ${readOnly ? "" : `<div class="btnrow"><button class="pill line small" type="button" data-fx="text">Edit name and texts</button>
          <button class="pill line small" type="button" data-fx="${retired ? "reinstate" : "retire"}">${retired ? "Reinstate for students" : "Retire this path"}</button>
          ${S.assistant.configured ? `<button class="pill gold small" type="button" data-fx="ask">Ask the assistant about this path</button>` : ""}</div>`}
        <div class="fx-h" style="margin-top:6px"><span class="kicker">Faculty · live evidence</span><span class="fx-src">dashboard postings · verification pipeline · O*NET 31.0</span></div>
        ${inDraft ? `<div data-sig class="fx-busy">Loading live signals…</div>` : `<p class="muted">Not in the draft yet: its live evidence appears once the change is approved into the draft.</p>`}`;
      pb.appendChild(sec);
      const slot = sec.querySelector("[data-sig]");
      if (slot)
        signals(p.key).then(r => { if (seq === panelSeq) slot.outerHTML = signalsHtml(r); })
          .catch(e => { if (seq === panelSeq) slot.outerHTML = `<div class="fx-err">${esc(e.message)}</div>`; });
      return;
    }
    if (n.kind === "tier") {
      const t = d.tier;
      sec.innerHTML = `<div class="fx-h"><span class="kicker">Faculty · ${TIERNAME(t)}</span></div>${lock}${readOnly || t === "0" ? (t === "0" ? `<p class="muted">The AYCE Digital orientation starts every path and cannot change.</p>` : "") :
        `<div class="btnrow"><button class="pill line small" type="button" data-fx="add" data-tier="${t}">Add a course to this tier</button></div>`}`;
      pb.appendChild(sec);
      return;
    }
    if ((n.kind === "course" || n.kind === "cert") && !d.ghost) {
      const t = d.tier, picks = LP.picksOf(p)[t] || [], i = picks.findIndex(x => x[0] === d.name), c = LP.CAT[d.name] || {};
      const roles = rolesFor(t, c).filter(r => r !== d.role);
      sec.innerHTML = `<div class="fx-h"><span class="kicker">Faculty · change this course</span></div>${lock}
        ${c.uploaded ? `<div class="note pend">${c.revises ? "This course's record was replaced by a course structure uploaded by faculty." : "Added by faculty from an uploaded course structure."}</div>` : ""}
        ${readOnly ? "" : t === "0" ? `<p class="muted">The orientation is fixed in every path.</p>` : `<div class="btnrow">
          <button class="pill line small" type="button" data-fx="remove">Remove from this path</button>
          <button class="pill line small" type="button" data-fx="up" ${i <= 0 ? "disabled" : ""}>Move up</button>
          <button class="pill line small" type="button" data-fx="down" ${i < 0 || i >= picks.length - 1 ? "disabled" : ""}>Move down</button>
          ${roles.length ? `<select data-fx-role aria-label="Change role"><option value="">Change role…</option>${roles.map(r => `<option value="${r}">${esc(LP.ROLE[r] || r)}</option>`).join("")}</select>` : ""}
          <button class="pill line small" type="button" data-fx="reupload">Upload a newer course structure</button></div>`}`;
      pb.appendChild(sec);
      const rs = sec.querySelector("[data-fx-role]");
      if (rs) rs.addEventListener("change", () => { if (rs.value) propose([{op: "role", path: p.key, tier: t, course: d.name, role: rs.value}], `${d.name}: role ${LP.ROLE[d.role] || d.role} → ${LP.ROLE[rs.value] || rs.value} in ${p.name}`).catch(e => toast(e.message, true)); });
    }
  }
  function onPanelClick(e) {
    const b = e.target.closest("[data-fx]"); if (!b || b.disabled) return;
    const n = LP.map.byId.get(LP.map.sel), d = (n && n.data) || {}, p = d.path && LP.byKey[d.path];
    const act = b.dataset.fx;
    const run = f => Promise.resolve().then(f).catch(err => toast(err.message, true));
    if (act === "open") return LP.openPath(b.dataset.key);
    if (!p) return;
    if (act === "text") return editTextDialog(p);
    if (act === "retire") return run(() => propose([{op: "retire", path: p.key}], `Retire ${p.name}`));
    if (act === "reinstate") return run(() => propose([{op: "reinstate", path: p.key}], `Reinstate ${p.name}`));
    if (act === "ask") { openDrawer(); const ta = document.getElementById("fai-text"); ta.value = `What should change in the ${p.name} path, given the live postings?`; ta.focus(); return; }
    if (act === "add") return addCourseDialog(p, b.dataset.tier);
    const t = d.tier, picks = LP.picksOf(p)[t] || [], i = picks.findIndex(x => x[0] === d.name);
    if (act === "remove") return run(() => propose([{op: "remove", path: p.key, tier: t, course: d.name}], `Remove ${d.name} from ${p.name}, ${TIERNAME(t)}`));
    if (act === "up" || act === "down") return run(() => propose([{op: "move", path: p.key, tier: t, course: d.name, index: i + (act === "up" ? -1 : 1)}], `Move ${d.name} ${act} in ${p.name}, ${TIERNAME(t)}`));
    if (act === "reupload") return uploadDialog({replace: d.name});
  }

  /* ---------- course upload ---------- */
  function uploadDialog(opts = {}) {
    if (VIEW) backToDraft();
    const courses = LP.D.catalog.filter(c => c.kind !== "orientation").map(c => c.name).sort((a, b) => a.localeCompare(b));
    const d = dialog({
      kicker: "Faculty · course structure", title: opts.replace ? `Upload a newer structure for “${opts.replace}”` : "Upload a course structure", wide: true,
      body: `<p class="muted">A course plan or syllabus (PDF, Word, text) up to 10 MB. The assistant reads its modules, and the skills, tools and O*NET work activities it teaches, each with a quote from the document; claims it cannot quote are dropped. The course is then scored against every path by the pipeline's own method, and placed where it fits as a proposal for you to approve.</p>
        <label class="fd-field"><span>Document</span><input type="file" id="fd-file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"></label>
        <div class="fd-opts" role="radiogroup" aria-label="What the document is">
          <label class="fd-opt"><input type="radio" name="what" value="new" ${opts.replace ? "" : "checked"}><span><b>A course not in the catalogue</b><br><span class="muted">Added as a new course and scored against every path.</span></span></label>
          <label class="fd-opt"><input type="radio" name="what" value="replace" ${opts.replace ? "checked" : ""}><span><b>A newer structure for a catalogue course</b><br><span class="muted">Replaces that course's record; its relevance is re-scored on every path.</span></span></label>
          <select id="fd-replace" aria-label="Catalogue course">${courses.map(n => `<option ${n === opts.replace ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
        </div>
        <div data-stage-host></div><div class="fx-err fd-err" hidden></div><div data-earlier></div>`,
      foot: `<button class="pill line" value="cancel">Cancel</button><button class="pill gold" type="button" data-a="send">Upload and read</button>`,
      actions: {
        review: async (dd, b) => {
          const u = await api(`/uploads/${b.dataset.id}`);
          dd.close();
          structureDialog(u, opts.replace || null);
        },
        send: async (dd, b) => {
          const f = dd.querySelector("#fd-file").files[0];
          if (!f) throw new Error("Choose a document first.");
          if (f.size > 10 * 1024 * 1024) throw new Error("The document is larger than 10 MB.");
          const replace = dd.querySelector("input[name=what]:checked").value === "replace" ? dd.querySelector("#fd-replace").value : null;
          busy(b, true);
          const host = dd.querySelector("[data-stage-host]");
          host.innerHTML = progressHtml("Uploading…");
          const fd = new FormData(); fd.append("file", f);
          const up = await api("/uploads", {body: fd});
          await waitJob(up.job.id, j => tickProgress(host, j));
          const view = await api(`/uploads/${up.upload.id}`);
          dd.close();
          structureDialog(view, replace);
        },
      },
    });
    const sel = d.querySelector("#fd-replace"), sync = () => { sel.disabled = d.querySelector("input[name=what]:checked").value !== "replace"; };
    d.querySelectorAll("input[name=what]").forEach(r => r.addEventListener("change", sync)); sync();
    // documents already uploaded: one whose reading finished after its dialog was closed can still be scored
    api("/uploads").then(r => {
      const done = (r.uploads || []).filter(u => u.status !== "failed").slice(0, 8); if (!done.length) return;
      d.querySelector("[data-earlier]").innerHTML = `<details><summary>${done.length} earlier upload${done.length > 1 ? "s" : ""}</summary><div class="fd-list">${done.map(u => `<div class="fd-row" style="cursor:default"><span></span><span>${esc(u.title || u.filename)}<small>${esc(u.filename)} · ${esc(u.status)} · ${esc(u.author)} · ${stamp(u.createdAt)}</small></span>${u.title ? `<button class="pill line small" type="button" data-a="review" data-id="${esc(u.id)}">Review and score</button>` : `<span class="fx-src">${esc(u.status)}</span>`}</div>`).join("")}</div></details>`;
    }).catch(() => {});
  }
  /* the catalogue course a document's own title names ("Fundamentals of Business Analysis (BA)" → "Fundamentals of Business Analysis") */
  function guessCourse(title) {
    const norm = x => String(x || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
    const t = norm(title), hit = t && LP.D.catalog.find(c => c.kind !== "orientation" && norm(c.name) === t);
    return hit ? hit.name : null;
  }
  function structureDialog(u, replace) {
    const s = u.structure;
    if (!s) { toast(u.error || "The document could not be read.", true); return; }
    const drop = u.dropped || [];
    const guess = replace || guessCourse(s.title);
    const courses = LP.D.catalog.filter(c => c.kind !== "orientation").map(c => c.name).sort((a, b) => a.localeCompare(b));
    dialog({
      kicker: `Course structure · ${esc(u.filename)}`, title: s.title, wide: true,
      body: `<div class="fd-chips"><span class="fd-chip">Tier ${s.tier}</span><span class="fd-chip">${esc(s.kind === "t3course" ? "Tier 3 course" : s.kind)}</span>${s.level ? `<span class="fd-chip">${esc(s.level)}</span>` : ""}${s.duration ? `<span class="fd-chip">${esc(s.duration)}</span>` : ""}<span class="fd-chip">read ${fmt(s.readChars)} of ${fmt(s.textChars)} characters</span></div>
        <p>${esc(s.summary)}</p>
        ${s.modules.length ? `<div><div class="fx-sub">${s.modules.length} modules</div><ul class="fx-tasks">${s.modules.slice(0, 12).map(m => `<li>${esc(m.title)}${m.topics.length ? ` <span class="fx-src">${m.topics.length} topics</span>` : ""}</li>`).join("")}${s.modules.length > 12 ? `<li>and ${s.modules.length - 12} more</li>` : ""}</ul></div>` : ""}
        <div><div class="fx-sub">${s.skills.length} skills, ${s.tools.length} tools, ${s.onet.length} O*NET work activities, each quoted from the document</div>
          <div style="display:grid;gap:8px;margin-top:6px">${[...s.skills.map(x => [x.key, x.depth, x.quote]), ...s.tools.map(x => [x.name, "tool", x.quote]), ...s.onet.map(x => [x.element, "O*NET", x.quote])].slice(0, 14).map(([k, dep, q]) => `<div class="fd-quote"><b>${esc(k)}</b> · ${esc(dep)}<br>“${esc(q)}”</div>`).join("")}</div></div>
        ${drop.length ? `<details><summary>${drop.length} claim${drop.length > 1 ? "s" : ""} dropped (no quote in the document, or not in the vocabulary)</summary><div class="fd-drop">${drop.slice(0, 30).map(x => `${esc(x.what)} “${esc(x.value)}”: ${esc(x.reason)}`).join("<br>")}</div></details>` : ""}
        <div class="fd-opts" role="radiogroup" aria-label="What to do with this structure">
          <label class="fd-opt"><input type="radio" name="sw" value="replace" ${guess ? "checked" : ""}><span><b>A newer structure for a catalogue course</b><br><span class="muted">Replaces that course's record; it keeps its tier and kind, and is re-scored on every path.${guess && !replace ? " Matched by the document's title." : ""}</span></span></label>
          <select id="fd-sreplace" aria-label="Catalogue course">${courses.map(n => `<option ${n === guess ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
          <label class="fd-opt"><input type="radio" name="sw" value="new" ${guess ? "" : "checked"}><span><b>A course not in the catalogue</b><br><span class="muted">Added as a new course, scored on every path and placed where it fits.</span></span></label>
        </div>
        <div class="fd-grid">
          <label class="fd-field"><span>Course name</span><input type="text" id="fd-name" maxlength="160" value="${esc(s.title)}"></label>
          <label class="fd-field"><span>Level</span><input type="text" id="fd-level" maxlength="40" value="${esc(s.level || "")}"></label>
          <label class="fd-field"><span>Tier</span><select id="fd-tier">${[1, 2, 3].map(t => `<option value="${t}" ${t === s.tier ? "selected" : ""}>Tier ${t}</option>`).join("")}</select></label>
          <label class="fd-field"><span>Kind</span><select id="fd-kind">${[["course", "Course"], ["certificate", "Certificate program"], ["t3course", "Standalone Tier 3 course"]].map(([k, l]) => `<option value="${k}" ${k === s.kind ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        </div>
        <div data-stage-host></div><div class="fx-err fd-err" hidden></div>`,
      foot: `<button class="pill line" value="cancel">Close</button><button class="pill gold" type="button" data-a="score">Score against every path</button>`,
      onOpen: dd => {
        const sync = () => {
          const rep = dd.querySelector("input[name=sw]:checked").value === "replace";
          dd.querySelector("#fd-sreplace").disabled = !rep;
          for (const id of ["#fd-name", "#fd-tier", "#fd-kind"]) dd.querySelector(id).disabled = rep;
        };
        dd.querySelectorAll("input[name=sw]").forEach(r => r.addEventListener("change", sync)); sync();
      },
      actions: {
        score: async (dd, b) => {
          busy(b, true);
          const host = dd.querySelector("[data-stage-host]");
          host.innerHTML = progressHtml("Starting the scorer…");
          const rep = dd.querySelector("input[name=sw]:checked").value === "replace" ? dd.querySelector("#fd-sreplace").value : null;
          const body = {action: "score", name: rep || dd.querySelector("#fd-name").value.trim(), level: dd.querySelector("#fd-level").value.trim() || null,
            tier: +dd.querySelector("#fd-tier").value, kind: dd.querySelector("#fd-kind").value, replace: rep};
          const r = await api(`/uploads/${u.id}`, {body});
          const out = await waitJob(r.job.id, j => tickProgress(host, j));
          dd.close();
          scoredDialog(out);
        },
      },
    });
  }
  function scoredDialog(out) {
    const sug = out.suggest || [];
    dialog({
      kicker: "Course scored", title: out.proposal ? out.proposal.summary : "Scored", wide: true,
      body: `${out.mean != null ? `<p>Mean relevance across all paths: <b>${Number(out.mean).toFixed(2)}</b>. ${out.task && out.task.calls != null ? `O*NET core-task fit used ${fmt(out.task.calls)} Decisions API calls.` : ""}</p>` : ""}
        ${sug.length ? `<div><div class="fx-sub">Where it fits, by the pipeline's pick rules</div><table class="fx-t"><thead><tr><th>Path</th><th>Slot</th><th class="n">Relevance</th><th class="n">Lift</th></tr></thead><tbody>${sug.slice(0, 6).map(x => `<tr><td>${esc(x.name)}${x.replaces ? `<small>in place of ${esc(x.replaces)}</small>` : ""}</td><td>${TIERNAME(String(x.tier))} · ${esc(LP.ROLE[x.role] || x.role)}</td><td class="n">${Number(x.score).toFixed(2)}</td><td class="n">${Number(x.lift).toFixed(2)}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${(out.notes || []).length ? `<div class="note gap">${out.notes.map(esc).join("<br>")}</div>` : ""}
        ${out.proposal ? effectsHtml(out.proposal) : ""}`,
      foot: out.proposal ? `<button class="pill line" value="cancel">Later (it stays in Proposals)</button><button class="pill gold" type="button" data-a="preview">Preview on the map</button>` : "",
      actions: {preview: async d => { d.close(); await refresh(); await previewProposal(out.proposal); }},
    });
    api("/state").then(s => { S.pending = s.pending; renderBar(); }).catch(() => {});
  }

  /* ---------- adding a path ---------- */
  function addPathDialog(seed = {}) {
    if (VIEW) backToDraft();
    const occ = new Map((seed.occ || []).map(c => [c, c]));
    const d = dialog({
      kicker: "Faculty · new learning path", title: "Add a learning path", wide: true,
      body: `<p class="muted">A path is defined by the O*NET occupations its postings are classified to, optionally narrowed by words in the job title. Check its live postings first; then the pipeline scores every course for it and proposes its picks by the same rules as every other path.</p>
        <div class="fd-grid">
          <label class="fd-field"><span>Career area</span><select id="fd-area">${S.program.areas.map(a => `<option value="${esc(a.key)}" ${a.key === seed.area ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
          <label class="fd-field"><span>Path name</span><input type="text" id="fd-pname" maxlength="80" value="${esc(seed.name || "")}" placeholder="e.g. Cybersecurity Analyst"></label>
        </div>
        <label class="fd-field"><span>O*NET occupations</span><input type="search" id="fd-occq" placeholder="Search by title or code, e.g. information security"><small>Live postings per occupation shown; pick one or more.</small></label>
        <div class="fd-occ" id="fd-occ"></div><div class="fd-list" id="fd-occr"></div>
        <label class="fd-field"><span>Title keywords (optional)</span><input type="text" id="fd-kw" value="${esc((seed.keywords || []).join(", "))}" placeholder="e.g. security, cyber"><small>Only postings whose title contains one of these words count, when set.</small></label>
        <label class="fd-field"><span>Why this path</span><textarea id="fd-why" rows="3" maxlength="1200">${esc(seed.why || "")}</textarea></label>
        <div data-prev></div><div data-stage-host></div><div class="fx-err fd-err" hidden></div>`,
      foot: `<button class="pill line" value="cancel">Cancel</button><button class="pill line" type="button" data-a="check">Check live postings</button><button class="pill gold" type="button" data-a="score" disabled>Score and propose</button>`,
      actions: {
        check: async (dd, b) => { busy(b, true); try { await check(dd); } finally { busy(b, false); } },
        score: async (dd, b) => {
          busy(b, true);
          const host = dd.querySelector("[data-stage-host]");
          host.innerHTML = progressHtml("Starting the scorer…");
          const r = await api("/paths", {body: {...form(dd), request: seed.request || "", evidenceIds: seed.evidenceIds || [], source: seed.source || "editor"}, ok: [422]});
          if (r._status === 422) { showPreview(dd, r.preview); host.innerHTML = ""; busy(b, false); return; }
          const out = await waitJob(r.job.id, j => tickProgress(host, j));
          dd.close();
          await refresh();
          if (out.proposal) { await previewProposal(out.proposal); toast(`${out.proposal.summary}: review it on the map, then approve or reject.`); }
        },
      },
    });
    const form = dd => ({area: dd.querySelector("#fd-area").value, name: dd.querySelector("#fd-pname").value.trim(), occ: [...occ.keys()],
      keywords: dd.querySelector("#fd-kw").value.split(",").map(x => x.trim()).filter(Boolean), why: dd.querySelector("#fd-why").value.trim()});
    const chips = () => { d.querySelector("#fd-occ").innerHTML = [...occ.entries()].map(([c, t]) => `<button type="button" data-code="${esc(c)}" aria-label="Remove ${esc(t)}">${esc(t)}</button>`).join(""); d.querySelector("[data-a=score]").disabled = true; };
    d.querySelector("#fd-occ").addEventListener("click", e => { const b = e.target.closest("[data-code]"); if (b) { occ.delete(b.dataset.code); chips(); } });
    let timer = null;
    d.querySelector("#fd-occq").addEventListener("input", e => {
      clearTimeout(timer);
      const q = e.target.value.trim();
      timer = setTimeout(async () => {
        if (q.length < 2) { d.querySelector("#fd-occr").innerHTML = ""; return; }
        const r = await api(`/onet?q=${encodeURIComponent(q)}`).catch(err => ({occupations: [], error: err.message}));
        d.querySelector("#fd-occr").innerHTML = r.occupations.map(o => `<label class="fd-row" data-code="${esc(o.code)}" data-title="${esc(o.title)}"><input type="checkbox" aria-label="${esc(o.title)} (${esc(o.code)})" ${occ.has(o.code) ? "checked" : ""}><span>${esc(o.title)}<small>${esc(o.code)}${o.jz != null ? ` · Job Zone ${o.jz}` : ""}${o.task ? ` · ${esc(o.task)}` : ""}</small></span><span class="num">${fmt(o.postings)}</span></label>`).join("") || `<p class="muted">${esc(r.error || "No O*NET occupation matches.")}</p>`;
      }, 250);
    });
    d.querySelector("#fd-occr").addEventListener("change", e => {
      const row = e.target.closest("[data-code]"); if (!row) return;
      if (e.target.checked) occ.set(row.dataset.code, row.dataset.title); else occ.delete(row.dataset.code);
      chips();
    });
    ["#fd-area", "#fd-pname", "#fd-kw"].forEach(s => d.querySelector(s).addEventListener("input", () => { d.querySelector("[data-a=score]").disabled = true; }));
    async function check(dd) {
      const r = await api("/paths", {body: {...form(dd), preview: true}});
      showPreview(dd, r.preview);
    }
    function showPreview(dd, pv) {
      // the server's normalised codes ("15-1212" → "15-1212.00") replace what was typed
      occ.clear();
      for (const c of pv.rule.occ || []) occ.set(c, ((pv.occupations || []).find(o => o.code === c) || {}).title || c);
      chips();
      dd.querySelector("[data-prev]").innerHTML = `<div class="fd-card ${pv.problems.length ? "" : "pub"}"><div><b>${fmt(pv.postings)} live postings</b> would be in “${esc(pv.name)}”${pv.rule.title ? ` <span class="meta">titles matching ${esc(pv.rule.title)}</span>` : ""}</div>
        ${pv.occupations.length ? `<table class="fx-t"><tbody>${pv.occupations.map(o => `<tr><td>${esc(o.title)}<small>${esc(o.code)}</small></td><td class="n">${fmt(o.postings)}</td></tr>`).join("")}</tbody></table>` : ""}
        ${pv.shifted.length ? `<span class="meta">Moves postings out of: ${pv.shifted.map(s => `${esc(s.name)} ${fmt(s.before)} → ${fmt(s.after)}`).join(" · ")}</span>` : ""}
        ${pv.problems.length ? `<div class="note weak">${pv.problems.map(esc).join("<br>")}</div>` : ""}</div>`;
      dd.querySelector("[data-a=score]").disabled = pv.problems.length > 0;
    }
    chips();
    if (seed.occ && seed.occ.length) check(d).catch(e => fail(d, e));
  }

  /* ---------- the assistant ---------- */
  let drawer = null;
  function buildDrawer() {
    drawer = document.createElement("aside");
    drawer.className = "fai"; drawer.id = "fai"; drawer.hidden = true; drawer.setAttribute("aria-label", "Faculty assistant");
    drawer.innerHTML = `<div class="fai-h"><div><span class="kicker">Assistant · ${esc(S.assistant.model || "")}</span><h3>Ask about the paths</h3>
        <span class="muted">Answers only from live postings, verified employers, O*NET and the course plans, with each figure cited. It proposes; nothing changes until you approve.</span></div>
        <button class="sd-x" type="button" aria-label="Close the assistant">×</button></div>
      <div class="fai-focus" id="fai-focus"></div>
      <div class="fai-log" id="fai-log" aria-live="polite"><div class="fai-empty"><p>Ask a question, or ask for a change. For example:</p><div class="fai-sugg">
        ${["Which Tier 2 skill in demand does this path not teach?", "Is the main certificate still the best fit?", "Which employers post for this path, and are they verified?", "Should we add a Cybersecurity Analyst path?", "Replace the weakest Tier 2 career course with a stronger one."].map(q => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div></div></div>
      <form class="fai-in" id="fai-form"><label class="sr" for="fai-text">Message to the assistant</label><textarea id="fai-text" rows="3" maxlength="4000" placeholder="Ask, or ask for a change…"></textarea>
        <div class="btnrow" style="justify-content:space-between"><span class="status">Replies take 30 seconds to 5 minutes.</span><button class="pill gold small" type="submit" id="fai-send">Send</button></div></form>`;
    document.body.appendChild(drawer);
    drawer.querySelector(".sd-x").addEventListener("click", closeDrawer);
    drawer.querySelector("#fai-form").addEventListener("submit", e => { e.preventDefault(); send(); });
    drawer.querySelector("#fai-text").addEventListener("keydown", e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } });
    drawer.addEventListener("click", e => {
      const q = e.target.closest("[data-q]"); if (q) { drawer.querySelector("#fai-text").value = q.dataset.q; drawer.querySelector("#fai-text").focus(); return; }
      const c = e.target.closest(".cite"); if (c) return showCite(c);
      if (e.target.closest("[data-clear-focus]")) { FOCUS = null; updateFocus(); }
    });
    updateFocus();
  }
  function openDrawer() { if (!drawer) buildDrawer(); drawer.hidden = false; drawer.querySelector("#fai-text").focus(); }
  function closeDrawer() { if (drawer) drawer.hidden = true; }
  function updateFocus() {
    const f = drawer && drawer.querySelector("#fai-focus"); if (!f) return;
    const p = FOCUS && LP.byKey[FOCUS];
    f.innerHTML = p ? `<span>Focus: <b>${esc(p.name)}</b> (selected on the map)</span><button class="linkish" type="button" data-clear-focus>Ask about all paths</button>` : `<span>Focus: all paths. Select a path on the map to focus on it.</span>`;
  }
  function citeHtml(text, cites) {
    return esc(text).replace(/\[([A-Z]\d{1,3})\]/g, (m, id) => cites && cites[id] ? `<button type="button" class="cite" data-id="${id}" aria-expanded="false">${id}</button>` : m);
  }
  function showCite(btn) {
    const msg = btn.closest(".fai-msg"), box = msg.querySelector(".fai-ev"), id = btn.dataset.id, text = (msg._cites || {})[id];
    const open = btn.classList.contains("on");
    msg.querySelectorAll(".cite").forEach(c => { c.classList.remove("on"); c.setAttribute("aria-expanded", "false"); });
    if (open) { box.hidden = true; return; }
    btn.classList.add("on"); btn.setAttribute("aria-expanded", "true");
    box.hidden = false; box.innerHTML = `<b>${id}</b> · ${esc(text)}`;
  }
  async function send() {
    const ta = drawer.querySelector("#fai-text"), btn = drawer.querySelector("#fai-send"), message = ta.value.trim();
    if (!message || btn.disabled) return;
    const log = drawer.querySelector("#fai-log");
    const empty = log.querySelector(".fai-empty"); if (empty) empty.remove();
    log.insertAdjacentHTML("beforeend", `<div class="fai-msg u"><span class="who">${esc(S.me.name)}</span><div class="bub">${esc(message)}</div></div>`);
    const wait = document.createElement("div");
    wait.className = "fai-msg a"; wait.innerHTML = `<span class="who">Assistant</span>${progressHtml("Sending…")}`;
    log.appendChild(wait); log.scrollTop = log.scrollHeight;
    ta.value = ""; btn.disabled = true;
    const selected = FOCUS && LP.byKey[FOCUS] ? FOCUS : null;
    const t0 = Date.now(), clock = setInterval(() => { const el = wait.querySelector("[data-elapsed]"); if (el) el.textContent = `Elapsed ${secs(Date.now() - t0)}`; }, 1000);
    try {
      const r = await api("/chat", {body: {message, history: CHAT.slice(-6), selected}});
      const out = await waitJob(r.job.id, j => { const st = wait.querySelector("[data-stage]"); if (st && j.stage) st.textContent = j.stage; });
      CHAT.push({role: "user", content: message}, {role: "assistant", content: out.status === "ok" ? out.reply : "(withheld)"});
      renderReply(wait, out);
    } catch (e) {
      wait.innerHTML = `<span class="who">Assistant</span><div class="fx-err">${esc(e.message)}</div>`;
    } finally {
      clearInterval(clock); btn.disabled = false; log.scrollTop = log.scrollHeight;
    }
  }
  function renderReply(el, out) {
    el._cites = out.citations || {};
    const meta = `<span class="fx-src">${esc(out.model)} · ${out.calls} call${out.calls > 1 ? "s" : ""} · ${secs(out.ms)}${out.focus && out.focus.length ? ` · evidence for ${esc(out.focus.map(k => (LP.byKey[k] || {}).name || k).join(", "))}` : ""}</span>`;
    if (out.status !== "ok") {
      el.innerHTML = `<span class="who">Assistant</span><div class="note weak"><b>Reply withheld.</b> It failed the server's checks, so it is not shown: ${esc((out.problems || []).slice(0, 3).join("; "))}. Try asking more narrowly.</div>${meta}`;
      return;
    }
    let cards = "";
    if (out.proposal) {
      const p = out.proposal;
      cards += `<div class="fd-card head" data-prop="${esc(p.id)}"><b>Proposed: ${esc(p.summary)}</b><ul>${(p.effects.lines || []).slice(0, 6).map(l => `<li>${esc(l)}</li>`).join("")}</ul>
        ${(p.effects.paths || []).map(x => x.coverageBefore && x.coverageAfter ? `<span class="meta">${esc(x.name)}: skill coverage ${x.coverageBefore.pending ? "pending" : pc(x.coverageBefore.value)} → ${x.coverageAfter.pending ? "pending" : pc(x.coverageAfter.value)}</span>` : "").join("")}
        ${p.warnings && p.warnings.warnings.length ? `<div class="note pend">${p.warnings.warnings.map(w => esc(w.message)).join("<br>")}</div>` : ""}
        <div class="btnrow"><button class="pill gold small" type="button" data-pa="preview">Preview on the map</button><button class="pill line small" type="button" data-pa="details">Details</button></div></div>`;
    }
    if (out.newPath) {
      const n = out.newPath;
      cards += `<div class="fd-card head"><b>Suggested new path: ${esc(n.name)}</b><span class="meta">${esc((S.program.areas.find(a => a.key === n.area) || {}).name || n.area)} · ${fmt(n.postings)} live postings · ${n.occupations.map(o => esc(o.title)).join(", ")}</span>
        ${n.shifted.length ? `<span class="meta">Moves postings out of ${n.shifted.map(s => `${esc(s.name)} (${fmt(s.before)} → ${fmt(s.after)})`).join(", ")}</span>` : ""}
        ${n.problems.length ? `<div class="note weak">${n.problems.map(esc).join("<br>")}</div>` : ""}
        <div class="btnrow"><button class="pill gold small" type="button" data-pa="newpath">Review and score this path</button></div></div>`;
    }
    for (const u of out.uploadRequests || [])
      cards += `<div class="fd-card"><b>Course structure needed: ${esc(u.course)}</b><span class="meta">${esc(u.reason)}</span><div class="btnrow"><button class="pill line small" type="button" data-pa="upload" data-course="${esc(u.course)}" data-known="${u.known ? 1 : 0}">Upload its structure</button></div></div>`;
    el.innerHTML = `<span class="who">Assistant</span><div class="bub">${citeHtml(out.reply, out.citations)}</div><div class="fai-ev" hidden></div>${cards}${meta}`;
    el.addEventListener("click", e => {
      const b = e.target.closest("[data-pa]"); if (!b) return;
      const run = f => Promise.resolve().then(f).catch(err => toast(err.message, true));
      if (b.dataset.pa === "preview") return run(() => previewProposal(out.proposal));
      if (b.dataset.pa === "details") return run(async () => proposalDialog(await api(`/proposals/${out.proposal.id}`)));
      if (b.dataset.pa === "newpath") { const n = out.newPath; return addPathDialog({area: n.area, name: n.name, occ: n.rule.occ, keywords: n.keywords, why: n.why, source: "assistant", request: CHAT.length ? CHAT[CHAT.length - 2].content : "", evidenceIds: Object.keys(out.citations || {})}); }
      if (b.dataset.pa === "upload") return uploadDialog(b.dataset.known === "1" ? {replace: b.dataset.course} : {});
    });
    S.pending = S.pending || [];
    if (out.proposal && !S.pending.some(p => p.id === out.proposal.id)) { S.pending.unshift({id: out.proposal.id, summary: out.proposal.summary, source: "assistant", author: out.proposal.author, createdAt: out.proposal.createdAt, baseId: out.proposal.baseId, baseNumber: out.proposal.baseNumber}); renderBar(); }
  }

  /* ---------- mount ---------- */
  function onBarClick(e) {
    const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
    const run = f => Promise.resolve().then(f).catch(err => toast(err.message, true));
    const a = b.dataset.act;
    if (a === "signout") return run(async () => { await fetch(`${API}/session`, {method: "DELETE", credentials: "same-origin"}); location.href = "/learning-paths/faculty"; });
    if (!S) return;
    if (a === "review") return run(reviewDialog);
    if (a === "proposals") return run(proposalsDialog);
    if (a === "assistant") return drawer && !drawer.hidden ? closeDrawer() : openDrawer();
    if (a === "upload") return uploadDialog();
    if (a === "addpath") return addPathDialog();
    if (a === "history") return run(historyDialog);
    if (a === "csv") return csvDialog();
    if (a === "back") return backToDraft();
    if (!VIEW) return;
    if (a === "details") return proposalDialog(VIEW.p);
    if (a === "approve") { busy(b, true); return run(() => decide(VIEW.p, "approve")).finally(() => busy(b, false)); }
    if (a === "reject") { busy(b, true); return run(() => decide(VIEW.p, "reject")).finally(() => busy(b, false)); }
    if (a === "rebase") { busy(b, true); return run(() => decide(VIEW.p, "rebase")).finally(() => busy(b, false)); }
    if (a === "vcompare") return run(() => compareDialog(VIEW.v.id, "draft"));
    if (a === "vrestore") { const v = VIEW.v; busy(b, true); return run(() => restoreVersion(v)).finally(() => busy(b, false)); }
  }
  function mount(lp) {
    LP = lp;
    const entry = document.getElementById("faculty-entry");
    if (entry) { entry.textContent = "Student view"; entry.href = "/learning-paths"; entry.title = "The page students see: the version faculty approved"; }
    const ok = document.getElementById("sd-ok"); if (ok) ok.textContent = "Propose this replacement";
    bar = document.createElement("div");
    bar.className = "fbar"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Faculty mode");
    bar.innerHTML = `<div class="container fbar-in"></div><div class="fb-band" hidden></div>`;
    const top = document.querySelector("header.top");
    (top ? top.after(bar) : document.body.prepend(bar));
    bar.addEventListener("click", onBarClick);
    renderBar(); renderBand();
    addEventListener("resize", positionBar);
    addEventListener("keydown", e => { if (e.key === "Escape" && drawer && !drawer.hidden && !document.querySelector("dialog[open]")) closeDrawer(); });
    if (!S) return;
    LP.hooks.panel = panel;
    LP.hooks.substitute = onSubstitute;
    document.getElementById("pb").addEventListener("click", onPanelClick);
    const sel = LP.map && LP.map.byId.get(LP.map.sel);
    if (sel) LP.showFor(sel);
  }

  window.LP_FACULTY = {load, mount};
})();
