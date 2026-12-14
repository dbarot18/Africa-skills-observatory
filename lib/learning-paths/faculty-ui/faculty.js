/* Faculty mode for the TEC learning paths.
 *
 * Injected into the generated student page for a signed-in faculty session (lib/learning-paths/faculty-page.ts),
 * so faculty review exactly what students see. It works like a git repository:
 *   - the map shows the DRAFT; every change (by hand on the map or in the path dialog, a course record edited or added
 *     in the course catalogue, an uploaded course structure or a new path) is first a PROPOSAL, previewed on the map
 *     with its effects computed by the server;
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
  let panelSeq = 0;
  const SIG = new Map();  // `${versionId}|${pathKey}` → signals
  let ALL = null;         // all-paths signals of the draft
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fmt = n => n == null ? "—" : Number(n).toLocaleString("en-US");
  const pc = (x, d = 1) => x == null ? "—" : (Math.round(x * 100 * 10 ** d) / 10 ** d).toFixed(d).replace(/\.0+$/, "") + "%";
  const day = iso => { try { return new Date(iso).toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric"}); } catch { return iso || ""; } };
  const stamp = iso => { try { return new Date(iso).toLocaleString("en-GB", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"}); } catch { return iso || ""; } };
  const month = m => { const [y, mo] = String(m).split("-"); return new Date(Date.UTC(+y, +mo - 1, 1)).toLocaleDateString("en-GB", {month: "short", year: "2-digit", timeZone: "UTC"}); };
  const secs = ms => ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${String(Math.round(ms / 1000) % 60).padStart(2, "0")} s`;
  const TIERNAME = t => t === "0" ? "Start here" : `Tier ${t}`;
  // "assistant": proposals and versions from the faculty assistant, which has been removed; their history keeps its label
  const SOURCE = {editor: "edited by hand", catalogue: "the course catalogue", assistant: "the assistant", upload: "a course upload", restore: "a restore", baseline: "the generated paths"};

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
      await sleep(1500);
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
        <button class="pill small" type="button" data-act="catalogue">Course catalogue</button>
        <button class="pill small" type="button" data-act="upload">Upload course</button>
        <button class="pill small" type="button" data-act="addpath">Edit / add path</button>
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
    const CH = {"course-added": "added", "course-removed": "removed", "course-replaced": "replaces", "course-moved": "moved", "role-changed": "new role", "catalog-updated": "course record changed"};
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
      body: list.length ? `<p class="muted">Each proposal is a change to the draft: made by hand, in the course catalogue, from a course upload or as a new path. Preview it on the map, then approve it into the draft or reject it.</p>
        <div style="display:grid;gap:10px">${list.map((p, i) => `<div class="fd-card head"><div class="fd-chips"><span class="fd-chip ${p.source === "assistant" ? "y" : "g"}">${esc(SOURCE[p.source] || p.source)}</span><span class="fd-chip">${esc(p.author)}</span><span class="fd-chip">${stamp(p.createdAt)}</span>${p.baseId !== S.draft.version.id ? `<span class="fd-chip o">made on v${p.baseNumber}</span>` : ""}${p.warnings && p.warnings.errors.length ? `<span class="fd-chip o">breaks a rule</span>` : ""}</div>
          <b>${esc(p.summary)}</b><ul>${(p.effects.lines || []).slice(0, 5).map(l => `<li>${esc(l)}</li>`).join("")}${p.effects.lines.length > 5 ? `<li>and ${p.effects.lines.length - 5} more</li>` : ""}</ul>
          <div class="btnrow"><button class="pill line small" type="button" data-a="open" data-i="${i}">Details</button><button class="pill gold small" type="button" data-a="preview" data-i="${i}">Preview on the map</button></div></div>`).join("")}</div>`
        : `<p>Changes you make on the map or in the path dialog, course uploads and new paths appear here for approval.</p>`,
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
      body: `<p class="muted">Every commit to the draft is a version. Any version can be viewed on the map, compared, restored as the draft (a new commit; nothing is lost) or approved for students. <b>Delete</b> takes back the latest change, as long as students have not been shown it.</p>
        <div style="display:grid;gap:10px">${vs.map((v, i) => {
          const head = v.id === h.draftId, pub = v.id === h.publishedId, last = v.approvals[v.approvals.length - 1];
          const deletable = head && !pub && !v.approvals.length && Boolean(v.parentId);
          return `<div class="fd-card ${pub ? "pub" : head ? "head" : ""}">
            <div class="fd-chips"><span class="fd-chip">v${v.number}</span>${head ? `<span class="fd-chip y">draft</span>` : ""}${pub ? `<span class="fd-chip g">students see this</span>` : ""}${last ? `<span class="fd-chip">approved ${day(last.publishedAt)} by ${esc(last.approvedBy)}</span>` : ""}<span class="fd-chip">${esc(SOURCE[v.source] || v.source)}</span></div>
            <div><b>${esc(v.message)}</b> <span class="meta">${esc(v.author)} · ${stamp(v.createdAt)} · ${esc(v.id)}</span></div>
            ${v.changes.length ? `<ul>${v.changes.slice(0, 6).map(c => `<li>${esc(c)}</li>`).join("")}${v.changes.length > 6 ? `<li>and ${v.changes.length - 6} more</li>` : ""}</ul>` : ""}
            ${last && last.note ? `<div class="fd-quote">${esc(last.note)}</div>` : ""}
            <div class="btnrow"><button class="pill line small" type="button" data-a="view" data-i="${i}">View on the map</button>
              ${pub ? "" : `<button class="pill line small" type="button" data-a="compare" data-i="${i}">Compare with students' version</button>`}
              ${head ? "" : `<button class="pill line small" type="button" data-a="restore" data-i="${i}">Restore as the draft</button>`}
              ${pub ? "" : `<button class="pill gold small" type="button" data-a="publish" data-i="${i}">Approve for students</button>`}
              <a class="pill line small" href="${API}/export?version=${encodeURIComponent(v.id)}&what=paths" download>CSV</a>
              ${deletable ? `<button class="pill line small fd-del" type="button" data-a="del" data-i="${i}">Delete this change</button>` : ""}</div></div>`;
        }).join("")}</div><div class="fx-err fd-err" hidden></div>`,
      actions: {
        view: async (d, b) => { d.close(); await viewVersion(vs[+b.dataset.i].id); },
        compare: async (d, b) => { d.close(); await compareDialog("published", vs[+b.dataset.i].id); },
        restore: async (d, b) => { busy(b, true); await restoreVersion(vs[+b.dataset.i]); d.close(); },
        del: async (d, b) => {
          const v = vs[+b.dataset.i], prev = vs[+b.dataset.i + 1];
          if (!confirm(`Delete v${v.number}, “${v.message}”?\n\nThe draft goes back to v${prev ? prev.number : "?"}. Students are not affected.`)) return;
          busy(b, true);
          const out = await api(`/versions/${encodeURIComponent(v.id)}`, {method: "DELETE"});
          d.close(); await refresh(`Deleted v${out.deleted.number}. The draft is back to v${out.draft.number}.`);
        },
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
  function candidates(p, t, picks = LP.picksOf(p)) {
    const inTier = new Set((picks[t] || []).map(x => x[0]));
    return LP.D.catalog.filter(c => String(c.tier) === t && (t === "3" ? (c.kind === "certificate" || c.kind === "t3course") : (c.kind === "course" || c.kind === "readiness")) && !inTier.has(c.name))
      .map(c => ({c, s: LP.score(p, c.name)})).sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name));
  }
  function addCourseDialog(p, t) {
    const pool = candidates(p, t);
    const d = dialog({
      kicker: `Add a course · ${TIERNAME(t)} · ${esc(p.name)}`, title: `Add a course to ${TIERNAME(t)}`, wide: true,
      body: `<p class="muted">Courses of this tier that are not in it yet, by relevance to ${esc(p.name)} (0–1). The change is a proposal: it shows on the map with its effect on skill coverage before you approve it.</p>
        <div class="fd-list" role="radiogroup" aria-label="Courses">${pool.map(({c, s}, i) => `<label class="fd-row" data-i="${i}"><input type="radio" name="c" value="${i}"><span>${esc(c.name)}<small>${esc(c.kind === "readiness" ? "Career readiness" : c.kind === "certificate" ? "Certificate program" : c.kind === "t3course" ? "Standalone Tier 3 course" : "Course")}${c.level ? " · " + esc(c.level) : ""}${c.uploaded ? (c.revises ? " · record edited by faculty" : " · added by faculty") : ""} · ${esc(LP.basis(p, c.name) || "")}</small></span><span class="num">${s.toFixed(2)}</span></label>`).join("") || `<p>Every course of this tier is already in it.</p>`}</div>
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

  /* Where a faculty course record came from: its first source line says whether it was edited in the course catalogue. */
  function recordNote(c) {
    const by = /^(Updated|Entered) by TEC faculty, (.*)$/.exec((c.source || [])[0] || "");
    if (c.revises) return by ? `This course's record was edited in the course catalogue (${esc(by[2])}).` : "This course's record was replaced by a course structure uploaded by faculty.";
    if (by && by[1] === "Entered") return `Added by faculty in the course catalogue (${esc(by[2])}).`;
    return `Added by faculty from an uploaded course structure${by ? `; its record was since edited in the course catalogue (${esc(by[2])})` : ""}.`;
  }

  /* The details panel: after the page renders a node's panel, faculty sections are added below it. */
  function panel(n, {pb}) {
    if (!S) return;
    const seq = ++panelSeq, d = n.data || {};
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
        ${readOnly ? "" : `<div class="btnrow"><button class="pill line small" type="button" data-fx="text">Edit this path</button>
          <button class="pill line small" type="button" data-fx="${retired ? "reinstate" : "retire"}">${retired ? "Reinstate for students" : "Retire this path"}</button></div>`}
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
        ${c.uploaded ? `<div class="note pend">${recordNote(c)}</div>` : ""}
        ${readOnly ? "" : t === "0" ? `<p class="muted">The orientation is fixed in every path.</p><div class="btnrow"><button class="pill line small" type="button" data-fx="record">Edit the course record</button></div>` : `<div class="btnrow">
          <button class="pill line small" type="button" data-fx="remove">Remove from this path</button>
          <button class="pill line small" type="button" data-fx="up" ${i <= 0 ? "disabled" : ""}>Move up</button>
          <button class="pill line small" type="button" data-fx="down" ${i < 0 || i >= picks.length - 1 ? "disabled" : ""}>Move down</button>
          ${roles.length ? `<select data-fx-role aria-label="Change role"><option value="">Change role…</option>${roles.map(r => `<option value="${r}">${esc(LP.ROLE[r] || r)}</option>`).join("")}</select>` : ""}
          <button class="pill line small" type="button" data-fx="record">Edit the course record</button>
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
    if (act === "text") return pathDialog({edit: p.key});
    if (act === "retire") return run(() => propose([{op: "retire", path: p.key}], `Retire ${p.name}`));
    if (act === "reinstate") return run(() => propose([{op: "reinstate", path: p.key}], `Reinstate ${p.name}`));
    if (act === "add") return addCourseDialog(p, b.dataset.tier);
    const t = d.tier, picks = LP.picksOf(p)[t] || [], i = picks.findIndex(x => x[0] === d.name);
    if (act === "remove") return run(() => propose([{op: "remove", path: p.key, tier: t, course: d.name}], `Remove ${d.name} from ${p.name}, ${TIERNAME(t)}`));
    if (act === "up" || act === "down") return run(() => propose([{op: "move", path: p.key, tier: t, course: d.name, index: i + (act === "up" ? -1 : 1)}], `Move ${d.name} ${act} in ${p.name}, ${TIERNAME(t)}`));
    if (act === "reupload") return uploadDialog({replace: d.name});
    if (act === "record") return run(() => catalogueDialog({edit: d.name}));
  }

  /* ---------- course upload ---------- */
  function uploadDialog(opts = {}) {
    if (VIEW) backToDraft();
    const courses = LP.D.catalog.filter(c => c.kind !== "orientation").map(c => c.name).sort((a, b) => a.localeCompare(b));
    const d = dialog({
      kicker: "Faculty · course structure", title: opts.replace ? `Upload a newer structure for “${opts.replace}”` : "Upload a course structure", wide: true,
      body: `<p class="muted">A course plan or syllabus (PDF, Word, text) up to 10 MB. A language model reads its modules, and the skills, tools and O*NET work activities it teaches, each with a quote from the document; claims it cannot quote are dropped. The course is then scored against every path by the pipeline's own method, and placed where it fits as a proposal for you to approve.</p>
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
      body: `${out.mean != null ? `<p>Mean relevance across all paths: <b>${Number(out.mean).toFixed(2)}</b>. ${!out.task ? "" : out.task.asked ? `O*NET core-task fit asked the Decisions API ${fmt(out.task.asked)} new question${out.task.asked === 1 ? "" : "s"}.` : "O*NET core-task fit came from answers already recorded: no Decisions API calls."}</p>` : ""}
        ${sug.length ? `<div><div class="fx-sub">Where it fits, by the pipeline's pick rules</div><table class="fx-t"><thead><tr><th>Path</th><th>Slot</th><th class="n">Relevance</th><th class="n">Lift</th></tr></thead><tbody>${sug.slice(0, 6).map(x => `<tr><td>${esc(x.name)}${x.replaces ? `<small>in place of ${esc(x.replaces)}</small>` : ""}</td><td>${TIERNAME(String(x.tier))} · ${esc(LP.ROLE[x.role] || x.role)}</td><td class="n">${Number(x.score).toFixed(2)}</td><td class="n">${Number(x.lift).toFixed(2)}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${(out.notes || []).length ? `<div class="note gap">${out.notes.map(esc).join("<br>")}</div>` : ""}
        ${out.proposal ? effectsHtml(out.proposal) : ""}`,
      foot: out.proposal ? `<button class="pill line" value="cancel">Later (it stays in Proposals)</button><button class="pill gold" type="button" data-a="preview">Preview on the map</button>` : "",
      actions: {preview: async d => { d.close(); await refresh(); await previewProposal(out.proposal); }},
    });
    api("/state").then(s => { S.pending = s.pending; renderBar(); }).catch(() => {});
  }

  /* ---------- the course catalogue ---------- */
  /* Every course a path can use. Faculty edit a course's record when its syllabus changes, or add a course; each is a
     proposal. The server (lib/learning-paths/catalogue.ts) checks the record and says whether the change moves the
     course's relevance, so it is scored again on every path as an uploaded course is, or only its record. */
  const KINDNAME = {course: "Course", certificate: "Certificate program", t3course: "University course", readiness: "Career readiness", orientation: "Orientation"};
  const ORIGIN = {generated: ["TEC course folders", ""], revised: ["Record edited by faculty", "y"], added: ["Added by faculty", "g"]};
  const NEWKIND = [["course|1", "Tier 1 course"], ["course|2", "Tier 2 course"], ["certificate|3", "Tier 3 certificate program"], ["t3course|3", "Tier 3 university course"]];
  const LEVELWORD = {entry: "Entry", intermediate: "Intermediate", advanced: "Advanced"};
  const KINDORDER = {orientation: 0, course: 1, readiness: 2, certificate: 3, t3course: 4};
  const kindLine = c => c.kind === "orientation" ? "Start here · orientation" : `Tier ${c.tier} · ${KINDNAME[c.kind] || c.kind}`;
  const codesOf = c => (c.codes || []).filter(x => x && !/^T3-/.test(x));
  const cut = (s, n) => (s = String(s || "")).length > n ? s.slice(0, n - 1) + "…" : s;
  const tierKey = c => c.kind === "orientation" ? "0" : String(c.tier);

  async function catalogueDialog(start = {}) {
    if (VIEW) backToDraft();
    const info = await api("/catalogue");
    const meta = Object.fromEntries(info.courses.map(c => [c.name, c]));
    const ci = (list, x) => list.find(v => v.toLowerCase() === String(x).trim().toLowerCase());
    let q = "", tf = "all", f = null, seq = 0, timer = null, last = null;
    const d = dialog({
      kicker: "Faculty · course catalogue", title: "Course catalogue", wide: true,
      body: `<div data-view class="fd-view"></div>
        <datalist id="fd-vp">${info.vocab.posting.map(k => `<option value="${esc(k)}">`).join("")}</datalist>
        <datalist id="fd-vr">${info.vocab.rating.map(k => `<option value="${esc(k)}">`).join("")}</datalist>
        <datalist id="fd-vt">${info.vocab.tools.map(k => `<option value="${esc(k)}">`).join("")}</datalist>`,
      foot: " ",
      actions: {
        list: () => showList(),
        tf: (dd, b) => { tf = b.dataset.t; view.querySelectorAll("[data-a=tf]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.t === tf))); rows(); },
        new: () => openForm(null),
        edit: (dd, b) => openForm(b.dataset.name),
        upload: dd => { const n = f && f.mode === "edit" ? f.name : null; dd.close(); uploadDialog(n ? {replace: n} : {}); },
        madd: () => { f.modules.push({title: "", topics: ""}); paintForm(true); const ins = view.querySelectorAll("[data-mf=title]"); if (ins.length) ins[ins.length - 1].focus(); check(); },
        mdel: (dd, b) => {
          const i = +b.dataset.i;
          f.modules.splice(i, 1);
          // a skill shown by the removed module needs another; later modules move up one
          for (const s of f.skills) if (s.shownBy !== "kept" && s.shownBy !== "") { const j = +s.shownBy; if (j === i) s.shownBy = ""; else if (j > i) s.shownBy = String(j - 1); }
          paintForm(true); check();
        },
        mmove: (dd, b) => {
          const i = +b.dataset.i, j = i + +b.dataset.by;
          if (j < 0 || j >= f.modules.length) return;
          [f.modules[i], f.modules[j]] = [f.modules[j], f.modules[i]];
          for (const s of f.skills) { if (s.shownBy === String(i)) s.shownBy = String(j); else if (s.shownBy === String(j)) s.shownBy = String(i); }
          paintForm(true); check();
        },
        sadd: () => addFrom("skill"),
        sdel: (dd, b) => { f.skills.splice(+b.dataset.i, 1); paintForm(true); check(); },
        tadd: (dd, b) => addFrom(b.dataset.k),
        tdel: (dd, b) => { f[b.dataset.k].splice(+b.dataset.i, 1); paintForm(true); check(); },
        save: async (dd, b) => {
          if (!f) return;
          clearTimeout(timer);
          busy(b, true);
          dd.querySelector(".fd-err").hidden = true;
          const r = await api("/catalogue", {body: {mode: f.mode, course: payload()}});
          if (r._status === 202) {
            const host = dd.querySelector("[data-stage-host]");
            host.innerHTML = progressHtml("Starting the scorer…") + `<p class="muted">Closing this window does not stop it: the proposal appears under Proposals when scoring ends.</p>`;
            const out = await waitJob(r.job.id, j => tickProgress(host, j));
            dd.close();
            scoredDialog(out);
            return;
          }
          dd.close();
          const p = r.proposal;
          S.pending.unshift({id: p.id, summary: p.summary, source: p.source, author: p.author, createdAt: p.createdAt, baseId: p.baseId, baseNumber: p.baseNumber});
          renderBar();
          await previewProposal(p);
          toast("Proposed. Details shows what it changes on each path that uses the course; approve or reject it there.");
        },
      },
    });
    const view = d.querySelector("[data-view]"), foot = d.querySelector(".sd-foot"), body = d.querySelector(".fd-body");
    const setTitle = t => { d.querySelector(".sd-head h3").textContent = t; d.setAttribute("aria-label", t); };

    /* the list */
    function showList() {
      f = null; last = null; clearTimeout(timer);
      setTitle("Course catalogue");
      view.innerHTML = `<p class="muted">Every course a path can use. When a syllabus changes, edit the course here; add a new course the same way. Each change is a proposal: nothing changes until it is approved, and students see it once you approve a version for them.</p>
        <div class="fd-catbar"><input type="search" id="fd-q" placeholder="Search by name, code or skill" aria-label="Search the catalogue" value="${esc(q)}">
          <div class="fd-seg" role="group" aria-label="Show a tier">${[["all", "All"], ["0", "Start here"], ["1", "Tier 1"], ["2", "Tier 2"], ["3", "Tier 3"]].map(([k, l]) => `<button type="button" class="fd-ib" data-a="tf" data-t="${k}" aria-pressed="${tf === k}">${l}</button>`).join("")}</div></div>
        <div class="fd-help" data-count></div>
        <table class="fx-t fd-cat"><thead><tr><th>Course</th><th>Tier · kind</th><th>Code</th><th>Level</th><th>Duration</th><th class="n">Paths</th><th></th></tr></thead><tbody data-rows></tbody></table>
        <div class="fx-err fd-err" hidden></div>`;
      foot.innerHTML = `<button class="pill line fd-left" type="button" data-a="upload">Upload a course plan</button><button class="pill line" value="cancel">Close</button><button class="pill gold" type="button" data-a="new">Add a course</button>`;
      const qi = view.querySelector("#fd-q");
      qi.addEventListener("input", () => { q = qi.value; rows(); });
      rows();
      body.scrollTop = 0;
    }
    function rows() {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = c => words.every(w => [c.name, c.desc, ...codesOf(c), ...Object.keys(c.skills || {})].some(x => String(x || "").toLowerCase().includes(w)));
      const all = LP.D.catalog, list = all.filter(c => (tf === "all" || tierKey(c) === tf) && hit(c))
        .sort((a, b) => tierKey(a).localeCompare(tierKey(b)) || (KINDORDER[a.kind] ?? 9) - (KINDORDER[b.kind] ?? 9) || a.name.localeCompare(b.name));
      const mine = info.courses.filter(c => c.origin !== "generated").length;
      view.querySelector("[data-count]").textContent = `${list.length === all.length ? `${all.length} courses` : `${list.length} of ${all.length} courses`}${mine ? ` · ${mine} edited or added by faculty` : ""} · paths: the active paths that use the course`;
      view.querySelector("[data-rows]").innerHTML = list.map(c => {
        const m = meta[c.name] || {}, o = ORIGIN[m.origin] || ORIGIN.generated;
        return `<tr><td><b>${esc(c.name)}</b>${o[1] ? ` <span class="fd-tag${o[1] === "y" ? " y" : ""}">${esc(o[0])}</span>` : ""}<small>${esc(c.desc || "")}</small></td>
          <td>${esc(kindLine(c))}</td><td>${esc(codesOf(c).join(", ") || "—")}</td><td>${esc(c.level ? LEVELWORD[c.level] || c.level : "—")}</td><td>${esc(c.duration || c.effort || "—")}</td>
          <td class="n">${m.paths != null ? fmt(m.paths) : "—"}</td><td class="n"><button type="button" class="fd-ib" data-a="edit" data-name="${esc(c.name)}">Edit</button></td></tr>`;
      }).join("") || `<tr><td colspan="7">No course matches.</td></tr>`;
    }

    /* a course's record */
    function openForm(name) {
      const c = name ? LP.CAT[name] : null;
      if (name && !c) throw new Error(`There is no course named “${name}”.`);
      const m = (c && meta[c.name]) || {relevance: {posting: [], rating: [], unstated: []}, scored: true, origin: "added", paths: 0};
      const taught = (c && c.skills) || {}, rel = m.relevance, ev = (c && c.evidence) || {};
      f = c ? {
        mode: "edit", name: c.name, kind: c.kind, tier: c.tier, scored: m.scored, origin: m.origin, paths: m.paths, effort: c.effort || "",
        codes: codesOf(c).join(", "), level: c.level || "", duration: c.duration || "", desc: c.desc || "", summary: c.summary || "",
        modules: (c.modules || []).map(x => ({title: x.title || "", topics: (x.topics || []).join("\n")})),
        // a skill the course teaches (with the line that shows it), or one its relevance rests on, or both
        skills: [...Object.keys(taught), ...rel.posting.filter(k => !(k in taught))].map(k => ({
          key: k, depth: taught[k] || "", line: ev[k] || null, shownBy: taught[k] && ev[k] ? "kept" : "", relevance: rel.posting.includes(k),
        })),
        rating: [...rel.rating], tools: [...(c.tools || [])],
      } : {mode: "add", name: "", kind: "course", tier: 2, scored: true, origin: "added", paths: 0, effort: "", codes: "", level: "", duration: "", desc: "", summary: "", modules: [], skills: [], rating: [], tools: []};
      last = null;
      paintForm(false);
      check(true);
    }
    const payload = () => ({
      name: f.name.trim(), kind: f.kind, tier: f.tier,
      codes: f.codes.split(",").map(x => x.trim()).filter(Boolean),
      level: f.level || null, duration: f.duration.trim() || null, desc: f.desc.trim(), summary: f.summary.trim(),
      modules: f.modules.map(x => ({title: x.title.trim(), topics: x.topics.split("\n").map(t => t.trim()).filter(Boolean)})),
      skills: f.skills.map(s => ({key: s.key, depth: s.depth || null, shownBy: s.shownBy === "kept" ? "kept" : s.shownBy === "" ? null : +s.shownBy, relevance: !!s.relevance})),
      rating: f.rating, tools: f.tools,
    });
    function paintForm(keepScroll) {
      const top = body.scrollTop, add = f.mode === "add", scored = add || f.scored;
      setTitle(add ? "Add a course" : f.name);
      const levels = ["", ...info.levels, ...(f.level && !info.levels.includes(f.level) ? [f.level] : [])];
      const o = ORIGIN[f.origin] || ORIGIN.generated;
      view.innerHTML = `<div><button type="button" class="linkish" data-a="list">← All courses</button></div>
        ${add ? `<p class="muted">A course the TEC course folders do not hold. Once proposed, it is scored against every path by the pipeline's own method and placed where it fits, for you to review on the map.</p>`
          : `<div class="fd-chips"><span class="fd-chip ${o[1]}">${esc(o[0])}</span><span class="fd-chip">${esc(kindLine(f))}</span><span class="fd-chip">in ${fmt(f.paths)} path${f.paths === 1 ? "" : "s"}</span></div>`}
        <div class="fd-grid">
          <label class="fd-field"><span>Name</span><input type="text" data-f="name" maxlength="120" value="${esc(f.name)}" ${add ? "" : "disabled"}>${add ? "" : `<small>A course keeps its name: paths and the history refer to it by name.</small>`}</label>
          <label class="fd-field"><span>What it is</span>${add ? `<select data-f="kindtier">${NEWKIND.map(([v, l]) => `<option value="${v}" ${v === `${f.kind}|${f.tier}` ? "selected" : ""}>${l}</option>`).join("")}</select>`
            : `<input type="text" value="${esc(kindLine(f))}" disabled><small>An edit keeps the course's tier and kind.</small>`}</label>
          <label class="fd-field"><span>Course code <em>(optional)</em></span><input type="text" data-f="codes" maxlength="120" value="${esc(f.codes)}" placeholder="e.g. PS301"><small>Several: separate them with commas.</small></label>
          <label class="fd-field"><span>Level</span><select data-f="level">${levels.map(v => `<option value="${esc(v)}" ${v === f.level ? "selected" : ""}>${v ? esc(LEVELWORD[v] || v) : "Not stated"}</option>`).join("")}</select>${f.kind === "certificate" ? `<small>When certificates are equally relevant, entry-level ones come first on paths whose jobs need little preparation.</small>` : ""}</label>
          <label class="fd-field"><span>Duration <em>(optional)</em></span><input type="text" data-f="duration" maxlength="80" value="${esc(f.duration)}" placeholder="${esc(f.effort || "e.g. 6 weeks, 20 hours")}">${!f.duration && f.effort ? `<small>The course plan states its effort as “${esc(cut(f.effort, 60))}”, which the panel shows until a duration is given.</small>` : ""}</label>
        </div>
        <label class="fd-field"><span>Description</span><input type="text" data-f="desc" maxlength="300" value="${esc(f.desc)}"><small>One line; lists and the course panel show it.</small></label>
        <label class="fd-field"><span>Course content</span><textarea data-f="summary" rows="3" maxlength="2000">${esc(f.summary)}</textarea><small>What students learn, in two or three sentences; the course panel shows it.</small></label>
        ${modulesHtml()}
        ${skillsHtml(scored)}
        ${scored ? `<div class="fd-sec"><div class="fd-th"><span>Relevance also rests on</span><span>O*NET 31.0</span></div>
            ${tagsHtml("rating", "O*NET skills, knowledge areas and abilities the course develops", f.rating, "fd-vr", "e.g. Speaking, Mathematics")}
            ${tagsHtml("tools", "Tools students use", f.tools, "fd-vt", "e.g. Microsoft Excel")}</div>`
          : `<div class="note gap">${f.kind === "orientation" ? "The orientation's relevance is set by the program design: every path starts with it." : "A career-readiness course's relevance is set by the program design, since postings cannot measure it."} Editing this record never changes it; the skills it teaches still count toward the skill coverage of the paths that include it.</div>`}
        <div data-check aria-live="polite"></div><div data-stage-host></div><div class="fx-err fd-err" hidden></div>`;
      foot.innerHTML = `<button class="pill line fd-left" type="button" data-a="upload">${add ? "Upload a course plan instead" : "Upload a newer course plan instead"}</button><button class="pill line" type="button" data-a="list">Back to the list</button><button class="pill gold" type="button" data-a="save" disabled>Propose this change</button>`;
      if (keepScroll) body.scrollTop = top; else body.scrollTop = 0;
      if (last) paintCheck(last);
    }
    const modulesHtml = () => `<div class="fd-sec"><div class="fd-th"><span>Modules · ${f.modules.length}</span><span>titles and topics as the syllabus states them</span></div>
      ${f.modules.map((x, i) => `<div class="fd-mod"><span class="fd-cn">${i + 1}</span>
        <div class="fd-modf"><input type="text" data-m="${i}" data-mf="title" maxlength="300" value="${esc(x.title)}" placeholder="Module title" aria-label="Module ${i + 1} title">
          <textarea data-m="${i}" data-mf="topics" rows="${Math.min(6, Math.max(2, x.topics.split("\n").length))}" placeholder="Topics, one per line" aria-label="Module ${i + 1} topics">${esc(x.topics)}</textarea></div>
        <span class="fd-cb"><button type="button" class="fd-ib" data-a="mmove" data-i="${i}" data-by="-1" ${i ? "" : "disabled"} aria-label="Move module ${i + 1} up">↑</button><button type="button" class="fd-ib" data-a="mmove" data-i="${i}" data-by="1" ${i < f.modules.length - 1 ? "" : "disabled"} aria-label="Move module ${i + 1} down">↓</button><button type="button" class="fd-ib" data-a="mdel" data-i="${i}" aria-label="Remove module ${i + 1}">Remove</button></span></div>`).join("")
        || `<div class="fd-mod"><span></span><span class="muted">No modules yet.${f.kind === "certificate" ? " A certificate with none shows students “content not yet published”." : ""}</span></div>`}
      <div class="fd-cpick add"><button type="button" class="fd-ib" data-a="madd">+ Add a module</button></div></div>`;
    const skillsHtml = scored => `<div class="fd-sec"><div class="fd-th"><span>Skills · ${f.skills.length}</span><span>skills job postings name</span></div>
      <p class="fd-help">A skill the course <b>teaches</b> counts toward the skill coverage of every path that includes the course, and its panel lists it with the line that shows it: a module of this syllabus, or the line already on record.${scored ? " A skill that <b>counts for relevance</b> is part of what the course's relevance to each path is scored from." : ""}</p>
      ${f.skills.length ? `<table class="fx-t fd-sk"><thead><tr><th>Skill</th><th>Taught</th><th>Shown by</th>${scored ? "<th>Relevance</th>" : ""}<th></th></tr></thead><tbody>${f.skills.map((s, i) => `<tr><td><b>${esc(s.key)}</b></td>
        <td><select data-s="${i}" data-sf="depth" aria-label="How ${esc(s.key)} is taught"><option value="">not taught</option>${info.depths.map(v => `<option value="${v}" ${v === s.depth ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td>${s.depth ? `<select data-s="${i}" data-sf="shownBy" aria-label="What shows ${esc(s.key)} is taught">${s.line ? `<option value="kept" ${s.shownBy === "kept" ? "selected" : ""}>The line on record</option>` : ""}<option value="" ${s.shownBy === "" ? "selected" : ""}>Choose a module…</option>${f.modules.map((x, j) => `<option value="${j}" ${s.shownBy === String(j) ? "selected" : ""}>Module ${j + 1}: ${esc(cut(x.title || "untitled", 48))}</option>`).join("")}</select>
          ${s.shownBy === "kept" && s.line ? `<small title="${esc(s.line[0])}">“${esc(cut(s.line[0], 120))}” · ${esc(cut(LP.docName(s.line[1]), 60))}</small>` : ""}` : `<span class="muted">—</span>`}</td>
        ${scored ? `<td><label class="fd-ck"><input type="checkbox" data-s="${i}" data-sf="relevance" ${s.relevance ? "checked" : ""}>counts</label></td>` : ""}
        <td class="n"><button type="button" class="fd-ib" data-a="sdel" data-i="${i}" aria-label="Remove ${esc(s.key)}">Remove</button></td></tr>`).join("")}</tbody></table>` : ""}
      <div class="fd-cpick add"><input type="text" list="fd-vp" data-new="skill" placeholder="Add a skill, e.g. sql, project management" aria-label="Add a skill"><button type="button" class="fd-ib" data-a="sadd">Add skill</button></div></div>`;
    const tagsHtml = (kind, label, list, dl, ph) => `<div class="fd-tagbox"><b>${label}</b><div class="fx-tags">${list.map((x, i) => `<span class="fx-tag">${esc(x)}<button type="button" class="fd-x" data-a="tdel" data-k="${kind}" data-i="${i}" aria-label="Remove ${esc(x)}">×</button></span>`).join("") || `<span class="muted">None.</span>`}</div>
      <div class="fd-cpick add"><input type="text" list="${dl}" data-new="${kind}" placeholder="${ph}" aria-label="Add to: ${label}"><button type="button" class="fd-ib" data-a="tadd" data-k="${kind}">Add</button></div></div>`;
    function addFrom(kind) {
      const inp = view.querySelector(`[data-new="${kind}"]`), raw = inp ? inp.value.trim() : "";
      if (!raw) return;
      d.querySelector(".fd-err").hidden = true;
      if (kind === "skill") {
        const k = ci(info.vocab.posting, raw);
        if (!k) throw new Error(`“${raw}” is not a skill job postings name.${ci(info.vocab.tools, raw) ? " It is an O*NET tool: add it under “Tools students use”." : " Choose one from the list as you type."}`);
        if (f.skills.some(s => s.key === k)) throw new Error(`“${k}” is already listed.`);
        f.skills.push({key: k, depth: "core", line: null, shownBy: f.modules.length === 1 ? "0" : "", relevance: f.mode === "add" || f.scored});
      } else {
        const k = ci(kind === "rating" ? info.vocab.rating : info.vocab.tools, raw);
        if (!k) throw new Error(`“${raw}” is not ${kind === "rating" ? "an O*NET 31.0 skill, knowledge area or ability" : "one of the O*NET tools the pipeline knows"}. Choose one from the list as you type.`);
        if (!f[kind].includes(k)) f[kind].push(k);
      }
      paintForm(true);
      const again = view.querySelector(`[data-new="${kind}"]`); if (again) again.focus();
      check();
    }

    /* the server's check: what changed, whether relevance is scored again, and what stops it */
    function check(now) {
      clearTimeout(timer);
      const save = foot.querySelector("[data-a=save]"); if (save) save.disabled = true;
      timer = setTimeout(async () => {
        if (!f) return;
        const my = ++seq;
        try {
          const r = await api("/catalogue", {body: {mode: f.mode, course: payload(), preview: true}});
          if (my !== seq || !f) return;
          last = r; paintCheck(r);
        } catch (e) {
          if (my !== seq || !f) return;
          const box = view.querySelector("[data-check]"); if (box) box.innerHTML = `<div class="fx-err">${esc(e.message)}</div>`;
        }
      }, now ? 0 : 450);
    }
    function paintCheck(r) {
      const box = view.querySelector("[data-check]"), save = foot.querySelector("[data-a=save]"); if (!box || !f) return;
      const add = f.mode === "add";
      box.innerHTML = r.problems.length ? `<div class="note weak"><b>Before this can be proposed:</b><ul class="fx-tasks">${r.problems.map(p => `<li>${esc(p)}</li>`).join("")}</ul></div>`
        : !r.changed ? `<div class="note gap">Nothing has changed yet.</div>`
        : `<div class="note ${r.rescore ? "pend" : "gap"}">${add ? "<b>A new course.</b>" : `<b>Changed:</b> ${esc(r.fields.join(", "))}.`} ${r.rescore
            ? `Its relevance ${add ? "is scored" : "will be scored again"} on every path by the pipeline's own method, as an uploaded course's is (usually 1–5 minutes)${add ? ", and it is placed where the pick rules would put it" : ""}. ${r.newText
              ? `${add ? "As a new course, its" : "Its description, content, module titles or skills changed, so its"} fit with each path's core tasks is asked of the Decisions API: <b>about ${fmt(r.questions)} question${r.questions === 1 ? "" : "s"}</b>, one for each occupation the paths are scored on (OpenAI, billed to the key in onet/.env).`
              : "Its text is unchanged, so its fit with each path's core tasks comes from answers already recorded, with no Decisions API calls."}`
            : "Its relevance stays as it is: only the course record changes."} Either way it is a proposal you review on the map before approving.</div>`;
      if (save) { save.disabled = !(r.changed && !r.problems.length); save.textContent = r.rescore ? (add ? "Score and propose" : "Score again and propose") : "Propose this change"; }
    }

    d.addEventListener("input", e => {
      const t = e.target; if (!f) return;
      if (t.dataset.f) {
        if (t.dataset.f === "kindtier") { const [k, tier] = t.value.split("|"); f.kind = k; f.tier = +tier; } else f[t.dataset.f] = t.value;
        check();
      } else if (t.dataset.m != null) { f.modules[+t.dataset.m][t.dataset.mf] = t.value; check(); }
    });
    d.addEventListener("change", e => {
      const t = e.target; if (!f) return;
      if (t.dataset.f === "kindtier") { paintForm(true); check(); return; }
      if (t.dataset.m != null && t.dataset.mf === "title")   // the module's name in the "shown by" lists
        d.querySelectorAll(`select[data-sf=shownBy] option[value="${t.dataset.m}"]`).forEach(op => { op.textContent = `Module ${+t.dataset.m + 1}: ${cut(t.value || "untitled", 48)}`; });
      if (t.dataset.s == null) return;
      const s = f.skills[+t.dataset.s];
      if (t.dataset.sf === "relevance") s.relevance = t.checked;
      else if (t.dataset.sf === "depth") {
        const was = s.depth; s.depth = t.value;
        if (!s.depth) s.shownBy = "";
        else if (!was) s.shownBy = s.line ? "kept" : f.modules.length === 1 ? "0" : "";
        paintForm(true);
      } else if (t.dataset.sf === "shownBy") { s.shownBy = t.value; paintForm(true); }
      check();
    });
    // Enter in a text field would submit the dialog's form, which closes it: in an "add" field it adds instead
    d.addEventListener("keydown", e => {
      const t = e.target;
      if (e.key !== "Enter" || !t.matches || !t.matches("input[type=text], input[type=search]")) return;
      e.preventDefault();
      if (t.dataset.new) { try { addFrom(t.dataset.new); } catch (err) { fail(d, err); } }
    });
    if (start.edit) openForm(start.edit); else if (start.add) openForm(null); else showList();
  }

  /* ---------- adding or editing a path ---------- */
  /* Adding a path: type the job, tick the jobs on the dashboard it is for. No O*NET codes, no title rules. */
  /* One dialog edits a path that exists (its name, texts, the jobs it is for and its courses) or adds a new one. */
  function pathDialog(seed = {}) {
    if (VIEW) backToDraft();
    const all = S.draft.content.paths;
    const opts = S.program.areas.map(a => {
      const ps = all.filter(p => p.area === a.key);
      return ps.length ? `<optgroup label="${esc(a.name)}">${ps.map(p => `<option value="${esc(p.key)}">${esc(p.name)}${p.status === "retired" ? " (retired)" : ""}</option>`).join("")}</optgroup>` : "";
    }).join("");
    let mode = null;
    const d = dialog({
      kicker: "Faculty · learning paths", title: "Edit or add a path", wide: true,
      body: `<label class="fd-field"><span>Path</span><select id="fd-which"><option value="">+ Add a new path</option>${opts}</select><small>Pick a path to change it, or add a new one.</small></label>
        <div id="fd-mode"></div><div data-prev aria-live="polite"></div><div data-stage-host></div><div class="fx-err fd-err" hidden></div>`,
      foot: `<button class="pill line fd-left" type="button" data-a="retire" hidden></button><button class="pill line" value="cancel">Cancel</button><button class="pill gold" type="button" data-a="save" disabled>Add path</button>`,
      actions: {
        save: (dd, b) => mode.save(b),
        retire: (dd, b) => mode.retire(b),
        dropkw: () => mode.dropkw(),
        edit: (dd, b) => switchTo(b.dataset.key),
        map: (dd, b) => { dd.close(); LP.openPath(b.dataset.key); },
      },
    });
    const which = d.querySelector("#fd-which");
    function switchTo(key) {
      if (mode) mode.stop();
      which.value = key || "";
      d.querySelector("[data-prev]").innerHTML = ""; d.querySelector("[data-stage-host]").innerHTML = ""; d.querySelector(".fd-err").hidden = true;
      mode = key ? editPathMode(d, all.find(p => p.key === key)) : newPathMode(d);
    }
    which.addEventListener("change", () => switchTo(which.value));
    switchTo(seed.edit || "");
  }
  const jobWhere = m => !m.now ? "in no path yet" : m.now.own ? `already the path <b>${esc(m.now.name)}</b> · <button type="button" class="linkish" data-a="edit" data-key="${esc(m.now.key)}">Edit it</button>` : `now in ${esc(m.now.name)}`;
  /* a job (O*NET occupation) as a row to tick; n: the jobs shown on the right */
  function jobRow(m, on, extra, n, fixed) {
    const eg = m.examples.length ? `e.g. ${m.examples.slice(0, 2).map(t => `“${esc(t)}”`).join(", ")}` : "";
    const sub = [eg, extra].filter(Boolean).join(" · ");
    return `<label class="fd-row${on ? " on" : ""}${fixed ? " fixed" : ""}" data-code="${esc(m.code)}">${fixed ? "<span></span>" : `<input type="checkbox" ${on ? "checked" : ""} aria-label="${esc(m.title)}">`}<span>${esc(m.title)}${sub ? `<small>${sub}</small>` : ""}</span><span class="num">${fmt(n)} job${n === 1 ? "" : "s"}</span></label>`;
  }
  function pathPreviewHtml(pv) {
    const head = pv.edit && !pv.jobsChanged ? `<b>${fmt(pv.postings)} job${pv.postings === 1 ? "" : "s"}</b> on the dashboard are in “${esc(pv.name)}”.`
      : `<b>${fmt(pv.postings)} job${pv.postings === 1 ? "" : "s"}</b> on the dashboard would be in “${esc(pv.name)}”${pv.edit ? ` (now ${fmt(pv.was)})` : ""}.`;
    return `<div class="fd-card ${pv.problems.length ? "" : "pub"}"><div>${head}</div>
      ${pv.overlap.length ? `<span class="meta">${pv.overlap.map(o => `${fmt(o.n)} of them ${pv.edit ? (o.n === 1 ? "is" : "are") : (o.n === 1 ? "stays" : "stay")} in ${esc(o.name)} as well`).join("; ")}${pv.edit ? "" : ": the new path would sit beside it"}.</span>` : ""}
      ${pv.shifted.length ? `<span class="meta">${pv.edit ? "Other paths: " : "Takes jobs from: "}${pv.shifted.map(s => `${esc(s.name)} ${fmt(s.before)} → ${fmt(s.after)}`).join(" · ")}</span>` : ""}
      ${pv.edit && pv.jobsChanged ? `<span class="meta">New jobs mean every course is scored again for this path and its courses are picked again by the program's rules. The proposal shows any course that changes before you approve.</span>` : ""}
      ${pv.edit && pv.coursesChanged ? `<div><span class="meta"><b>${pv.courseLines.length} course change${pv.courseLines.length === 1 ? "" : "s"}</b>${pv.coverage && pv.coverage.before && pv.coverage.after ? ` · skill coverage ${covText(pv.coverage.before)} → ${covText(pv.coverage.after)}` : ""}</span><ul>${pv.courseLines.map(l => `<li>${esc(l)}</li>`).join("")}</ul></div>` : ""}
      ${pv.edit && pv.courseWarnings && pv.courseWarnings.length ? `<div class="note pend">${pv.courseWarnings.map(esc).join("<br>")}</div>` : ""}
      ${pv.problems.length ? `<div class="note weak">${pv.problems.map(esc).join("<br>")}</div>` : ""}</div>`;
  }
  const covText = c => c.pending ? "pending" : pc(c.value);
  /* the save step both modes share: score (a job) or propose at once, then show the proposal on the map */
  async function savePath(d, b, payload, label) {
    busy(b, true);
    const host = d.querySelector("[data-stage-host]");
    host.innerHTML = progressHtml(label);
    try {
      const r = await api("/paths", {body: payload, ok: [422]});
      if (r._status === 422) { d.querySelector("[data-prev]").innerHTML = pathPreviewHtml(r.preview); host.innerHTML = ""; busy(b, false); return; }
      const out = r.job ? await waitJob(r.job.id, j => tickProgress(host, j)) : r;
      d.close();
      await refresh();
      if (out.proposal) { await previewProposal(out.proposal); toast(`${out.proposal.summary}: review it on the map, then approve or reject.`); }
    } catch (e) { host.innerHTML = ""; throw e; }
  }

  function newPathMode(d) {
    const $ = sel => d.querySelector(sel);
    const picked = new Map();                         // code -> job match, in the order ticked
    let auto = true, areaSet = false, live = true;
    let last = {matches: [], partial: false}, searchTimer = null, prevTimer = null, sseq = 0, pseq = 0;
    $("#fd-mode").innerHTML = `<label class="fd-field"><span>What job is this path for?</span><input type="text" id="fd-pname" maxlength="80" autocomplete="off" value="" placeholder="e.g. Software Tester, Cybersecurity Analyst, Nurse"><small>This becomes the path's name. Matching jobs on the dashboard appear below as you type.</small></label>
      <div class="fd-field"><span>Jobs it is for</span><div class="fd-list" id="fd-match" aria-live="polite"></div></div>
      <div class="fd-grid">
        <label class="fd-field"><span>Career area</span><select id="fd-area">${S.program.areas.map(a => `<option value="${esc(a.key)}">${esc(a.name)}</option>`).join("")}</select></label>
        <label class="fd-field"><span>Why this path <em>(optional)</em></span><input type="text" id="fd-why" maxlength="600" value="" placeholder="e.g. testing jobs keep growing on the dashboard"></label>
      </div>`;
    const save = $("[data-a=save]"), retire = $("[data-a=retire]");
    save.textContent = "Add path"; save.disabled = true; retire.hidden = true;
    const form = () => ({area: $("#fd-area").value, name: $("#fd-pname").value.trim(), occ: [...picked.keys()], why: $("#fd-why").value.trim()});
    function renderMatches() {
      const q = $("#fd-pname").value.trim();
      const rows = [...picked.values()].map(m => jobRow(m, true, jobWhere(m), m.postings)).concat(last.matches.filter(m => !picked.has(m.code)).map(m => jobRow(m, false, jobWhere(m), m.postings)));
      const note = q.length < 2 ? (rows.length ? "" : "Type a job title above.")
        : !last.matches.length ? `No job on the dashboard matches “${esc(q)}”. Try another title, or fewer words.`
        : last.partial ? "No job title has every word; these have most of them." : "";
      $("#fd-match").innerHTML = rows.join("") + (note ? `<p class="muted">${note}</p>` : "");
    }
    function syncArea() {
      const first = picked.values().next().value;
      if (!areaSet && first && first.now) $("#fd-area").value = first.now.area;
    }
    async function search() {
      const q = $("#fd-pname").value.trim(), my = ++sseq;
      const r = q.length < 2 ? {matches: [], partial: false} : await api(`/onet?q=${encodeURIComponent(q)}`);
      if (my !== sseq || !live) return;               // a newer search is on its way, or the dialog moved on
      last = r;
      if (auto) { picked.clear(); if (r.matches[0]) picked.set(r.matches[0].code, r.matches[0]); }   // until faculty tick for themselves
      syncArea(); renderMatches(); queuePreview();
    }
    function queuePreview() { clearTimeout(prevTimer); save.disabled = true; prevTimer = setTimeout(() => preview().catch(e => fail(d, e)), 400); }
    async function preview() {
      const f = form(), my = ++pseq;
      if (!f.name || !f.occ.length) { $("[data-prev]").innerHTML = f.name && last.matches.length ? `<p class="muted">Tick the jobs this path is for.</p>` : ""; return; }
      const r = await api("/paths", {body: {...f, preview: true}});
      if (my !== pseq || !live) return;
      $("[data-prev]").innerHTML = pathPreviewHtml(r.preview);
      save.disabled = r.preview.problems.length > 0;
    }
    $("#fd-pname").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => search().catch(e => fail(d, e)), 250); queuePreview(); });
    $("#fd-match").addEventListener("change", e => {
      const r = e.target.closest("[data-code]"); if (!r) return;
      auto = false;
      const m = picked.get(r.dataset.code) || last.matches.find(x => x.code === r.dataset.code);
      if (e.target.checked && m) picked.set(m.code, m); else picked.delete(r.dataset.code);
      syncArea(); renderMatches(); queuePreview();
    });
    $("#fd-area").addEventListener("change", () => { areaSet = true; queuePreview(); });
    renderMatches();
    $("#fd-pname").focus();
    return {
      save: b => savePath(d, b, form(), "Scoring every course for this path…"),
      retire: () => {},
      dropkw: () => {},
      stop: () => { live = false; clearTimeout(searchTimer); clearTimeout(prevTimer); },
    };
  }

  /* The courses of a path, edited in the path dialog. Each change is one of the changes the map makes (replace, add,
     remove, move, role), applied to a working copy here so the list shows it, and sent with the save; the server applies
     them to the draft, checks the program's rules and words them for the history. Tier 0, the orientation, is fixed. */
  function courseEditor(d, p, changed) {
    const host = d.querySelector("#fd-courses");
    const ep = LP.byKey[p.key] || p;                              // the path as the page has it, with its relevance scores
    const copy = x => JSON.parse(JSON.stringify(x || {}));
    const orig = copy(p.picks);
    let work = copy(p.picks), ops = [], swapping = null;          // swapping: "tier|course" whose replacement list is open
    const retired = p.status === "retired";
    const KIND = {readiness: "Career readiness", certificate: "Certificate program", t3course: "Standalone Tier 3 course", course: "Course"};
    const rel = n => ep.scores && ep.scores[n] ? `relevance ${LP.score(ep, n).toFixed(2)}` : "no relevance score on this path";
    const same = () => LP.TIERS.every(t => JSON.stringify(work[t] || []) === JSON.stringify(orig[t] || []));
    function apply(o) {
      const list = work[o.tier] = work[o.tier] || [];
      const at = list.findIndex(x => x[0] === (o.op === "replace" ? o.from : o.course));
      if (o.op === "replace") list[at] = [o.to, list[at][1]];
      else if (o.op === "add") list.splice(o.index == null ? list.length : Math.max(0, Math.min(list.length, o.index)), 0, [o.course, o.role]);
      else if (o.op === "remove") list.splice(at, 1);
      else if (o.op === "move") { const [x] = list.splice(at, 1); list.splice(Math.max(0, Math.min(list.length, o.index)), 0, x); }
      else if (o.op === "role") list[at] = [list[at][0], o.role];
    }
    function change(o) {
      o = {path: p.key, ...o};
      ops.push(o); apply(o); swapping = null;
      render(); changed();
    }
    const roleOptions = (t, c, role) => { const rs = rolesFor(t, c); if (!rs.includes(role)) rs.unshift(role); return rs; };
    /* An added course takes its tier's first role, as on the map (the trending course comes in as trending); the
       role can be changed in its row. */
    function defaultRole(t, c) {
      const roles = rolesFor(t, c);
      if (t === "3" && c.name === S.program.rules.trending && roles.includes("trending")) return "trending";
      return roles[0] || "elective";
    }
    const option = ({c, s}) => `<option value="${esc(c.name)}">${esc(c.name)} · ${s.toFixed(2)}${c.uploaded ? " · uploaded" : ""}</option>`;
    function tierHtml(t) {
      const list = work[t] || [], was = orig[t] || [];
      if (t === "0") return `<div class="fd-tier"><div class="fd-th"><span>${TIERNAME(t)}</span></div>${list.map(([n]) => `<div class="fd-crow fixed"><span class="fd-cn">1</span><span class="fd-cname">${esc(n)}<small>The orientation starts every path and cannot change.</small></span></div>`).join("")}</div>`;
      const wn = was.map(x => x[0]), nn = list.map(x => x[0]);
      const removed = was.filter(x => !nn.includes(x[0])), added = list.filter(x => !wn.includes(x[0]));
      // as the history words it: a removal and an addition at the same position are a replacement
      const replaces = new Map();
      for (const r of removed) { const at = wn.indexOf(r[0]), a = added.find(v => nn.indexOf(v[0]) === at && !replaces.has(v[0])); if (a) replaces.set(a[0], r[0]); }
      const kept = lcs(wn.filter(n => nn.includes(n)), nn.filter(n => wn.includes(n)));
      const rows = list.map(([n, role], i) => {
        const c = LP.CAT[n] || {}, o = was.find(x => x[0] === n);
        const tags = [!o ? (replaces.has(n) ? `replaces ${replaces.get(n)}` : "added") : "", o && !kept.has(n) ? "moved" : "", o && o[1] !== role ? `was ${LP.ROLE[o[1]] || o[1]}` : ""].filter(Boolean);
        const open = swapping === `${t}|${n}`;
        const pool = open ? candidates(ep, t, work).filter(({c: x}) => rolesFor(t, x).includes(role)) : [];
        return `<div class="fd-crow${!o ? " add" : tags.length ? " move" : ""}" data-tier="${t}" data-course="${esc(n)}">
          <span class="fd-cn">${i + 1}</span>
          <span class="fd-cname">${esc(n)}${tags.map(x => `<span class="fd-tag${o ? " y" : ""}">${esc(x)}</span>`).join("")}<small>${esc(KIND[c.kind] || "Course")}${c.level ? " · " + esc(c.level) : ""} · ${rel(n)}</small></span>
          <select data-c="role" aria-label="Role of ${esc(n)}">${roleOptions(t, c, role).map(r => `<option value="${esc(r)}" ${r === role ? "selected" : ""}>${esc(LP.ROLE[r] || r)}</option>`).join("")}</select>
          <span class="fd-cb"><button type="button" class="fd-ib" data-c="up" ${i === 0 ? "disabled" : ""} aria-label="Move ${esc(n)} up" title="Move up">↑</button><button type="button" class="fd-ib" data-c="down" ${i === list.length - 1 ? "disabled" : ""} aria-label="Move ${esc(n)} down" title="Move down">↓</button><button type="button" class="fd-ib" data-c="swap" aria-expanded="${open}" aria-label="Replace ${esc(n)}">Replace</button><button type="button" class="fd-ib" data-c="remove" aria-label="Remove ${esc(n)}">Remove</button></span>
        </div>${open ? `<div class="fd-cpick" data-tier="${t}" data-course="${esc(n)}">${pool.length
          ? `<select data-c="replace" aria-label="Replace ${esc(n)} with"><option value="">Replace with… (courses that can take this ${esc(LP.ROLE[role] || role)} slot, most relevant first)</option>${pool.map(option).join("")}</select>`
          : `<span class="muted">No other ${TIERNAME(t)} course can take this ${esc(LP.ROLE[role] || role)} slot.</span>`}<button type="button" class="linkish" data-c="swap">Cancel</button></div>` : ""}`;
      }).join("");
      const gone = removed.filter(x => ![...replaces.values()].includes(x[0])).map(([n, role]) => `<div class="fd-crow rem" data-tier="${t}" data-course="${esc(n)}">
          <span class="fd-cn">–</span><span class="fd-cname"><del>${esc(n)}</del><span class="fd-tag o">removed</span><small>was ${esc(LP.ROLE[role] || role)}, position ${wn.indexOf(n) + 1}</small></span><span></span>
          <span class="fd-cb"><button type="button" class="fd-ib" data-c="restore" aria-label="Put ${esc(n)} back">Put back</button></span></div>`).join("");
      const pool = candidates(ep, t, work);
      return `<div class="fd-tier"><div class="fd-th"><span>${TIERNAME(t)} · ${esc(LP.TIER[t] || "")}</span><span>${list.length} course${list.length === 1 ? "" : "s"}</span></div>${rows}${gone}
        <div class="fd-cpick add" data-tier="${t}">${pool.length ? `<select data-c="add" aria-label="Add a course to ${TIERNAME(t)}"><option value="">+ Add a course to ${TIERNAME(t)}… (most relevant first)</option>${pool.map(option).join("")}</select>` : `<span class="muted">Every ${TIERNAME(t)} course is in this path.</span>`}</div></div>`;
    }
    function render() {
      if (retired) { host.innerHTML = `<p class="muted">Reinstate the path to change its courses.</p>`; return; }
      host.innerHTML = LP.TIERS.map(tierHtml).join("") + (same() ? "" : `<div><button type="button" class="linkish" data-c="reset">Undo every course change</button></div>`);
    }
    host.addEventListener("click", e => {
      const b = e.target.closest("button[data-c]"); if (!b || b.disabled) return;
      e.preventDefault();
      const row = b.closest("[data-tier]"), t = row && row.dataset.tier, n = row && row.dataset.course, act = b.dataset.c;
      if (act === "reset") { work = copy(orig); ops = []; swapping = null; render(); changed(); return; }
      const list = work[t] || [], i = list.findIndex(x => x[0] === n);
      if (act === "swap") { swapping = swapping === `${t}|${n}` ? null : `${t}|${n}`; render(); const s = host.querySelector("select[data-c=replace]"); if (s) s.focus(); return; }
      if (act === "up" || act === "down") return change({op: "move", tier: t, course: n, index: i + (act === "up" ? -1 : 1)});
      if (act === "remove") return change({op: "remove", tier: t, course: n});
      if (act === "restore") {
        const was = orig[t] || [], at = was.findIndex(x => x[0] === n);
        return change({op: "add", tier: t, course: n, role: was[at][1], index: Math.min(at, list.length)});
      }
    });
    host.addEventListener("change", e => {
      const sel = e.target.closest("select[data-c]"); if (!sel || !sel.value) return;
      const row = sel.closest("[data-tier]"), t = row.dataset.tier, n = row.dataset.course, act = sel.dataset.c;
      if (act === "role") return change({op: "role", tier: t, course: n, role: sel.value});
      if (act === "replace") return change({op: "replace", tier: t, from: n, to: sel.value});
      if (act === "add") return change({op: "add", tier: t, course: sel.value, role: defaultRole(t, LP.CAT[sel.value] || {})});
    });
    render();
    return {changed: () => !same(), ops: () => ops.slice()};
  }

  function editPathMode(d, p) {
    const $ = sel => d.querySelector(sel);
    const save = $("[data-a=save]"), retire = $("[data-a=retire]");
    const retired = p.status === "retired";
    let info = null, keepFilter = true, live = true;
    const ticked = new Set(), extra = new Map();      // codes ticked; jobs added from the search
    let found = [], findText = "", findTimer = null, prevTimer = null, fseq = 0, pseq = 0;
    save.textContent = "Save changes"; save.disabled = true;
    retire.hidden = false; retire.textContent = retired ? "Reinstate this path" : "Retire this path";
    $("#fd-mode").innerHTML = `<div class="fd-grid">
        <label class="fd-field"><span>Name</span><input type="text" id="fd-ename" maxlength="120" value="${esc(p.name)}"></label>
        <label class="fd-field"><span>Short label <em>(where space is tight)</em></span><input type="text" id="fd-eshort" maxlength="120" value="${esc(p.short || "")}"></label>
      </div>
      <div class="fd-field"><span>Jobs it is for</span><div class="fd-list" id="fd-match" aria-live="polite"><p class="muted fx-busy">Loading the jobs this path counts now…</p></div></div>
      <p class="meta" id="fd-kw" hidden></p>
      <label class="fd-field"><span>Why this path</span><textarea id="fd-ewhy" rows="3" maxlength="1200">${esc(p.why || "")}</textarea><small>Shown to students under the path.</small></label>
      <label class="fd-field"><span>Catalogue gap</span><textarea id="fd-egap" rows="2" maxlength="1200">${esc(p.gap || "")}</textarea><small>What the course catalogue does not cover for this career.</small></label>
      <div class="fd-field"><span>Courses</span><div id="fd-courses" class="fd-courses"></div>
        <small>Reorder, replace, remove or add courses and change their roles; they are saved with the rest as one proposal. Relevance to this path is on a scale of 0 to 1. <button type="button" class="linkish" data-a="map" data-key="${esc(p.key)}">Show this path on the map</button></small></div>`;
    const courses = courseEditor(d, p, queuePreview);
    const editable = () => info && !info.fallback && !info.retired;
    const form = () => ({
      edit: p.key, name: $("#fd-ename").value.trim(), short: $("#fd-eshort").value.trim(), why: $("#fd-ewhy").value.trim(), gap: $("#fd-egap").value.trim(),
      ...(editable() ? {occ: [...ticked], keepFilter} : {}),
      ...(courses.changed() ? {courses: courses.ops()} : {}),
    });
    function render() {
      if (!info) return;
      const box = $("#fd-match");
      if (!editable()) {
        const why = info.retired ? "Reinstate the path to change its jobs." : "This path takes the jobs in its area that no other path takes, so its jobs follow from the other paths. To move a job out of it, add that job to another path.";
        box.innerHTML = info.current.map(m => jobRow(m, true, "", m.here, true)).join("") + `<p class="muted">${why}</p>`;
        $("#fd-kw").hidden = true;
        return;
      }
      const listed = new Set([...info.current.map(m => m.code), ...extra.keys()]);
      const of = m => m.here < m.postings ? `${fmt(m.here)} of its ${fmt(m.postings)} jobs` : "";
      box.innerHTML = info.current.map(m => jobRow(m, ticked.has(m.code), of(m), m.here)).join("")
        + [...extra.values()].map(m => jobRow(m, ticked.has(m.code), jobWhere(m), m.postings)).join("")
        + `<div class="fd-find"><input type="text" id="fd-find" maxlength="80" autocomplete="off" value="${esc(findText)}" placeholder="Add a job: type a title, e.g. Penetration Tester" aria-label="Find a job to add"></div>`
        + found.filter(m => !listed.has(m.code)).map(m => jobRow(m, false, jobWhere(m), m.postings)).join("");
      const kw = $("#fd-kw");
      kw.hidden = !info.filter.length;
      kw.innerHTML = !info.filter.length ? "" : keepFilter
        ? `Only job titles about ${info.filter.map(w => `“${esc(w)}”`).join(", ")} count, for every job above. <button type="button" class="linkish" data-a="dropkw">Count every title</button>`
        : `Every job title counts. <button type="button" class="linkish" data-a="dropkw">Count only titles about ${info.filter.slice(0, 3).map(w => `“${esc(w)}”`).join(", ")}${info.filter.length > 3 ? "…" : ""}</button>`;
    }
    function bindFind() {
      const inp = $("#fd-find"); if (!inp) return;
      inp.addEventListener("input", () => { findText = inp.value; clearTimeout(findTimer); findTimer = setTimeout(() => find(inp.value).catch(e => fail(d, e)), 250); });
    }
    async function find(q) {
      const my = ++fseq, t = q.trim();
      const r = t.length < 2 ? {matches: []} : await api(`/onet?q=${encodeURIComponent(t)}`);
      if (my !== fseq || !live) return;
      found = r.matches;
      const inp = $("#fd-find"), at = inp ? inp.selectionStart : null;
      render(); bindFind();
      const again = $("#fd-find"); if (again) { again.focus(); if (at != null) again.setSelectionRange(at, at); }
    }
    function queuePreview() { clearTimeout(prevTimer); save.disabled = true; prevTimer = setTimeout(() => preview().catch(e => fail(d, e)), 400); }
    async function preview() {
      const my = ++pseq;
      const r = await api("/paths", {body: {...form(), preview: true}});
      if (my !== pseq || !live) return;
      $("[data-prev]").innerHTML = pathPreviewHtml(r.preview);
      save.disabled = !r.preview.changed || r.preview.problems.length > 0;
    }
    $("#fd-match").addEventListener("change", e => {
      const row = e.target.closest("[data-code]"); if (!row || e.target.type !== "checkbox") return;
      const code = row.dataset.code, m = found.find(x => x.code === code);
      if (e.target.checked) { ticked.add(code); if (m && !info.current.some(x => x.code === code)) extra.set(code, m); } else ticked.delete(code);
      render(); bindFind(); queuePreview();
    });
    for (const id of ["#fd-ename", "#fd-eshort", "#fd-ewhy", "#fd-egap"]) $(id).addEventListener("input", queuePreview);
    (async () => {
      info = await api(`/onet?path=${encodeURIComponent(p.key)}`);
      if (!live) return;
      for (const m of info.current) ticked.add(m.code);
      render(); bindFind(); queuePreview();
    })().catch(e => fail(d, e));
    return {
      save: b => savePath(d, b, form(), "Saving…"),
      retire: async b => {
        busy(b, true); d.close();
        await propose([{op: retired ? "reinstate" : "retire", path: p.key}], `${retired ? "Reinstate" : "Retire"} ${p.name}`);
      },
      dropkw: () => { keepFilter = !keepFilter; render(); bindFind(); queuePreview(); },
      stop: () => { live = false; clearTimeout(findTimer); clearTimeout(prevTimer); },
    };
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
    if (a === "catalogue") return run(() => catalogueDialog());
    if (a === "upload") return uploadDialog();
    if (a === "addpath") return pathDialog();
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
    if (top) top.after(bar); else document.body.prepend(bar);
    bar.addEventListener("click", onBarClick);
    renderBar(); renderBand();
    addEventListener("resize", positionBar);
    if (!S) return;
    LP.hooks.panel = panel;
    LP.hooks.substitute = onSubstitute;
    document.getElementById("pb").addEventListener("click", onPanelClick);
    const sel = LP.map && LP.map.byId.get(LP.map.sel);
    if (sel) LP.showFor(sel);
  }

  window.LP_FACULTY = {load, mount};
})();
