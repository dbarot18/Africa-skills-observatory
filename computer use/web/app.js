const $ = id => document.getElementById(id);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
const pretty = value => String(value ?? '').replace(/_/g, ' ');
const num = value => Number(value ?? 0).toLocaleString();

/** Only render a link we can parse; page-supplied strings are never injected as markup. */
function link(url, label) {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return el('span', label ?? url);
    const a = el('a', label ?? parsed.hostname);
    a.href = parsed.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  } catch { return el('span', label ?? String(url)); }
}
const tag = value => el('span', pretty(value), `tag ${value}`);

/** "2 h 10 m" reads better than "130 minutes" at run-planning scale. */
function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours && minutes) return `${hours} h ${minutes} m`;
  if (hours) return `${hours} h`;
  if (minutes) return `${minutes} min`;
  return `${Math.round(seconds)} s`;
}

let companies = [], selected = null, countriesLoaded = false, pace = { seconds: 90, measured: false };
// The Run tab must never estimate off the Companies tab's filtered view: a
// filter set over there would silently change the estimate over here.
let allCompanies = [];

for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => {
    for (const other of document.querySelectorAll('nav button')) other.setAttribute('aria-current', String(other === button));
    for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== `view-${button.dataset.view}`;
    if (button.dataset.view === 'companies') loadCompanies();
    if (button.dataset.view === 'dataset') loadDataset();
  };
}

/* ── overview ───────────────────────────────────────────────────────────── */
async function loadOverview() {
  let data;
  try { data = await (await fetch('/api/overview')).json(); }
  catch { return; }

  const researched = Object.entries(data.states).filter(([s]) => s !== 'not_researched').reduce((sum, [, n]) => sum + n, 0);
  const metrics = [
    ['Companies in database', data.inventory.companies],
    ['Researched', researched],
    ['Registry verified', data.tags.registry_verified ?? 0],
    ['Evidence pages', data.evidence.company_evidence ?? 0],
    ['Screenshots', data.screenshots.count],
  ];
  $('metrics').replaceChildren(...metrics.map(([label, value]) => {
    const cell = el('div', null, 'metric');
    cell.append(el('span', label, 'label'), el('b', num(value)));
    return cell;
  }));

  $('tag-breakdown').replaceChildren(...Object.entries(data.tags)
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => {
      const row = el('div', null, 'legend-row');
      row.append(el('span', num(n), 'count'), tag(name));
      return row;
    }));

  const labels = {
    company_evidence: 'pages that can support a fact',
    discovery_proof: 'search pages — link provenance only',
    blocked: 'CAPTCHA, login wall or blank render — never proof',
  };
  $('evidence-breakdown').replaceChildren(...Object.entries(data.evidence).map(([kind, n]) => {
    const row = el('div', null, 'legend-row');
    // The unit is spelled out: the panel beside this one counts companies, and
    // the identical-looking chips made 63 blocked pages read as 63 companies.
    row.append(el('span', num(n), 'count'), tag(kind), el('span', labels[kind] ?? '', 'what'));
    return row;
  }));

  $('dataset-info').textContent = researched
    ? `${num(researched)} of ${num(data.inventory.companies)} companies researched · ${num(data.evidence.company_evidence ?? 0)} evidence pages · ${num(data.screenshots.count)} screenshots (${(data.screenshots.bytes / 1e6).toFixed(1)} MB)`
    : `No companies researched yet. ${num(data.inventory.companies)} are registered from ${num(data.inventory.postings)} postings.`;

  $('runs').replaceChildren(...(data.runs.length ? data.runs.map(run =>
    el('div', `${new Date(run.started_at).toLocaleString()} · ${run.companies} company(ies) · ${run.finished_at ? 'finished' : 'running'}`))
    : [el('div', 'No runs yet.')]));

  const live = Boolean(data.active);
  // Cancel stays visible at all times and is simply inert when idle, so it is
  // never mistaken for a missing feature.
  for (const id of ['run-headed', 'run-headless']) $(id).disabled = live;
  // Watch has a second reason to stay disabled — no display on this host — so
  // a finished run must not re-enable a button that was never usable.
  $('run-watch').disabled = live || !watchUrl;
  $('run-cancel').disabled = !live;
  if (live) $('run-state').textContent = 'A run is in progress.';
  if (data.log) $('run-log').textContent = data.log;

  pace = { seconds: data.secondsPerCompany ?? 90, measured: Boolean(data.measuredPace) };
  updateEstimate();
}

/** The estimate is measured from past runs' own action traces, not guessed. */
function updateEstimate() {
  const requested = Number($('run-limit').value) || 1;
  const requestedLanes = Number($('run-concurrency').value) || 1;

  // Estimate exactly what this run will do: the same country and employer
  // filters the runner will apply, over the whole inventory, counting only
  // companies that do not already have a result.
  const country = $('run-country').value;
  let pool = allCompanies;
  if (country && country !== 'all') pool = pool.filter(c => c.country === country);
  const available = pool.filter(c => c.verification_tag === 'not_researched').length;
  const count = Math.min(requested, available);
  // Four lanes cannot make one company finish in a quarter of the time.
  const lanes = Math.max(1, Math.min(requestedLanes, count));
  const basis = pace.measured
    ? `${pace.seconds}s median per company, measured from previous runs`
    : `${pace.seconds}s per company assumed — no completed runs to measure yet`;
  const scope = country && country !== 'all' ? country : '';

  if (!count) {
    $('estimate-time').textContent = 'Nothing to do';
    $('estimate-basis').textContent = scope
      ? `Every company ${scope ? 'in ' + scope : ''} has already been researched.`
      : 'Every company has already been researched.';
    return;
  }
  $('estimate-time').textContent = duration((pace.seconds * count) / lanes);
  $('estimate-basis').textContent =
    `${num(count)} unresearched compan${count === 1 ? 'y' : 'ies'}${scope ? ' in ' + scope : ''}`
    + (count > 1 ? ` ÷ ${lanes} at a time` : '')
    + ` · ${basis}.`;
}
$('run-limit').onchange = updateEstimate;
$('run-concurrency').onchange = updateEstimate;
$('run-country').onchange = updateEstimate;

/* ── which machine is doing the work ────────────────────────────────────── */
// Whether a visible browser can be shown at all. Held here so the Watch button
// can be disabled with a reason rather than silently doing nothing.
let watchUrl = null;

function describeUptime(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  return seconds < 90 ? `${Math.round(seconds)} s` : duration(seconds);
}

async function loadMachine() {
  let data;
  try { data = await (await fetch('/api/machine')).json(); } catch { return; }

  watchUrl = data.watchUrl ?? null;
  const onEc2 = data.where === 'ec2';
  $('machine-title').textContent = onEc2
    ? `EC2 · ${data.instanceType ?? 'unknown type'}`
    : 'This computer';

  // Spot is worth calling out: it can be reclaimed mid-run. That is safe here
  // (finished companies are committed and never re-researched) but the operator
  // should not be surprised by a run that stops on its own.
  const facts = onEc2
    ? [
        ['Instance', data.instanceId],
        ['Type', data.instanceType],
        ['Region', data.region],
        ['Purchase', data.lifecycle === 'spot' ? 'spot — can be reclaimed mid-run' : (data.lifecycle ?? 'on-demand')],
        ['Host', data.publicHostname],
        ['Server uptime', describeUptime(data.uptimeSeconds)],
      ]
    : [
        ['Host', data.inContainer ? 'local container' : 'local machine'],
        ['Server uptime', describeUptime(data.uptimeSeconds)],
      ];

  $('machine-facts').replaceChildren(...facts.flatMap(([term, value]) => {
    if (value == null || value === '') return [];
    return [el('dt', term), el('dd', String(value), 'mono')];
  }));

  const watchable = Boolean(watchUrl);
  $('run-watch').disabled = !watchable;
  $('watch-note').textContent = watchable
    ? 'Watch opens a live view of one visible browser. It is capped at a single company — a headed browser costs about twice the time and memory of a headless one.'
    : (data.watchReason ?? '');

  // Two links, doing different jobs: "watch" shows the browser working right
  // now, "console" reaches the machine itself even when this page cannot.
  const links = $('machine-links');
  links.replaceChildren(...[
    watchable ? link(new URL(watchUrl, location.href).href, 'Open the live browser view →') : null,
    data.consoleUrl ? link(data.consoleUrl, 'This instance in the AWS console →') : null,
  ].filter(Boolean));

  $('machine-note').textContent = onEc2
    ? 'This instance is billed while it is running. A backfill started here powers the machine off when the queue empties.'
    : 'Nothing here is billed. Runs use this machine’s own Chrome.';
}

/* ── government register coverage ───────────────────────────────────────── */
async function loadRegistries() {
  let data;
  try { data = await (await fetch('/api/registries')).json(); } catch { return; }

  $('registry-kicker').textContent =
    `Government registers — ${data.working.length} searchable, ${data.blocked.length} gated, ${data.missing.length} with no public lookup`;

  $('registry-working').replaceChildren(...data.working.map(row => {
    const line = el('div', null, 'legend-row');
    line.append(tag('registry_verified'), el('span', `${row.country} — ${row.authority}`, 'what'));
    return line;
  }));

  // A register that exists but will not answer us is a different situation from
  // a country with no register at all, and is worth stating separately.
  $('registry-blocked').replaceChildren(...data.blocked.map(row => {
    const note = el('div', null, 'note warn');
    note.append(el('strong', `${row.country} — ${row.authority}`),
      el('p', row.barrier ?? 'Exists, but our browser cannot search it.', 'muted'));
    return note;
  }));

  $('registry-missing').replaceChildren(...data.missing.map(row => {
    const line = el('div', null, 'dupe');
    line.append(el('div', row.country, 'where'), el('div', row.reason, 'names'));
    return line;
  }));
}

/* ── possible duplicate employers ──────────────────────────────────────── */
async function loadDuplicates() {
  let groups;
  try { groups = await (await fetch('/api/duplicates')).json(); } catch { return; }
  const panel = $('dupe-panel');
  panel.hidden = !groups.length;
  if (!groups.length) return;
  $('dupe-list').replaceChildren(...groups.slice(0, 60).map(group => {
    const row = el('div', null, 'dupe');
    row.append(el('div', group.country, 'where'));
    const names = el('div', null, 'names');
    for (const member of group.members) {
      // Bold marks the ones already researched — those are the paid duplicates.
      const researched = member.state !== 'not_researched';
      names.append(el('span', `${member.name} (${member.postings})`, researched ? 'done' : ''));
    }
    row.append(names);
    return row;
  }));
  const total = groups.reduce((sum, g) => sum + g.members.length, 0);
  $('dupe-panel').querySelector('.label').textContent =
    `Data quality — ${num(groups.length)} groups, ${num(total)} employers`;
}

/* ── companies ──────────────────────────────────────────────────────────── */
async function loadCompanies() {
  const params = new URLSearchParams();
  if ($('filter-country').value) params.set('country', $('filter-country').value);
  if ($('filter-tag').value) params.set('tag', $('filter-tag').value);
  if ($('filter-q').value.trim()) params.set('q', $('filter-q').value.trim());
  companies = await (await fetch(`/api/companies?${params}`)).json();
  if (!allCompanies.length || ![...params].length) allCompanies = companies;

  if (!countriesLoaded && companies.length) {
    const counts = new Map();
    for (const row of companies) counts.set(row.country, (counts.get(row.country) ?? 0) + 1);
    for (const select of [$('filter-country'), $('run-country')]) {
      for (const [name, n] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) {
        const option = el('option', `${name} (${n})`); option.value = name; select.append(option);
      }
    }
    countriesLoaded = true;
  }
  $('company-count').textContent = `${num(companies.length)} companies`;
  // Say the real number, so "every remaining" is never mistaken for a page size.
  const remaining = allCompanies.filter(c => c.verification_tag === 'not_researched').length;
  const all = $('run-all');
  if (all) all.textContent = `Every remaining company (${num(remaining)})`;
  updateEstimate();

  const list = $('company-list');
  list.replaceChildren();
  const perCountry = new Map();
  for (const row of companies) perCountry.set(row.country, (perCountry.get(row.country) ?? 0) + 1);

  let country = null;
  for (const row of companies) {
    if (row.country !== country) {
      country = row.country;
      const head = el('div', null, 'country-head');
      head.append(el('span', country), el('span', String(perCountry.get(country))));
      list.append(head);
    }
    const button = el('button', null, 'company-btn');
    button.setAttribute('aria-current', String(row.company_id === selected));
    button.append(el('strong', row.company_name));
    const meta = el('div', null, 'meta');
    meta.append(tag(row.verification_tag), el('span', `${row.posting_count} posting(s)`, 'muted'));
    button.append(meta);
    button.onclick = () => { selected = row.company_id; loadCompanies(); showCompany(row.company_id); };
    list.append(button);
  }
  if (!companies.length) list.append(el('p', 'No companies match these filters.', 'muted'));
}

async function showCompany(id) {
  const box = $('company-detail');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  const data = await (await fetch(`/api/company/${id}`)).json();
  const r = data.record;
  box.replaceChildren();

  box.append(el('div', `${r.country} · ${r.posting_count} posting(s)`, 'label'));
  box.append(el('h2', r.company_name, 'section-title company-title'));
  const head = el('div', null, 'row');
  head.append(tag(r.verification_tag));
  if (r.website) head.append(link(r.website, r.website));
  box.append(head);

  if (r.research_state === 'not_researched') {
    box.append(el('hr', null, 'rule thin'),
      el('p', 'This company has not been researched yet. Start a run from the Run tab.', 'muted'));
    return;
  }

  if (data.risks.length) {
    box.append(el('hr', null, 'rule thin'), el('div', 'Risk signals — human review required, not a finding of fraud', 'label'));
    for (const risk of data.risks) box.append(el('p', `△ ${pretty(risk.kind)}: “${risk.quote}”`));
  }

  if (data.contacts.length) {
    box.append(el('hr', null, 'rule thin'), el('div', 'Public business contacts', 'label'));
    for (const contact of data.contacts) box.append(el('p', `${pretty(contact.kind)} — ${contact.value}`));
  }

  if (data.facts.length) {
    box.append(el('hr', null, 'rule'), el('h2', 'Supported facts', 'section-title'));
    const grid = el('div', null, 'grid2');
    for (const fact of data.facts) {
      const card = el('div', null, 'fact');
      card.append(el('div', pretty(fact.field), 'label'), el('div', fact.value, 'value'), el('blockquote', `“${fact.quote}”`));
      const source = data.observations.find(o => o.id === fact.observation_id);
      if (source) card.append(link(source.url, source.website_name || source.website_domain));
      grid.append(card);
    }
    box.append(grid);
  } else {
    box.append(el('hr', null, 'rule thin'),
      el('p', 'No sufficiently supported facts were collected. That is unknown — not a finding that this company does not exist.', 'muted'));
  }

  const usable = data.observations.filter(o => o.kind !== 'blocked' && o.screenshot_id);
  const evidence = usable.filter(o => o.kind === 'company_evidence');
  const discovery = usable.filter(o => o.kind === 'discovery_proof');
  if (evidence.length) {
    box.append(el('hr', null, 'rule'), el('h2', 'Evidence', 'section-title'),
      el('p', 'Pages that can support a fact.', 'muted'), shots(evidence));
  }
  if (discovery.length) {
    box.append(el('hr', null, 'rule'), el('h2', 'Link provenance', 'section-title'),
      el('p', 'Where a link was found. Never the source of a fact.', 'muted'), shots(discovery));
  }

  const blocked = data.observations.filter(o => o.kind === 'blocked');
  if (blocked.length) {
    box.append(el('hr', null, 'rule thin'), el('div', 'Access barriers', 'label'),
      el('p', 'These sources refused the browser or rendered blank. Their screenshots are deliberately not shown as proof. This means unknown, never that the company is absent.', 'muted'));
    for (const page of blocked) box.append(el('p', `⊘ ${page.website_domain} — ${pretty(page.access_barrier)}`, 'mono'));
  }

  const why = el('details');
  why.append(el('summary', 'Why this company was selected'),
    el('p', `${r.posting_count} posting(s) in the job database from: ${r.job_sources || 'unknown source'}.`, 'muted'),
    el('p', 'Job-board history controls which companies appear here. It is not evidence about a company.', 'muted'));
  box.append(why);

  if (data.trace.length) {
    const details = el('details');
    details.append(el('summary', 'What the model actually did'));
    const trace = el('div', null, 'trace');
    for (const event of data.trace) {
      const line = el('div');
      line.append(el('span', event.actor, `who ${event.actor}`), el('span', ` ${event.event}${event.url ? ' → ' + event.url : ''}`));
      trace.append(line);
    }
    details.append(trace);
    box.append(details);
  }

  const texts = el('details');
  texts.append(el('summary', `Captured page text — ${data.observations.length} pages`));
  for (const page of data.observations) {
    const block = el('div', null, 'text-block');
    block.append(link(page.url, page.website_name || page.website_domain), el('span', ' '), tag(page.kind));
    block.append(el('div', `${page.id} · ${num(page.text_length)} characters · ${new Date(page.retrieved_at).toLocaleString()}`, 'mono'));
    block.append(el('pre', page.page_text || '(no text captured)', 'page-text'));
    texts.append(block);
  }
  box.append(texts);

  if (r.limitations) {
    const details = el('details');
    details.append(el('summary', 'Limitations'), el('p', r.limitations, 'muted'));
    box.append(details);
  }
}

function shots(rows) {
  const grid = el('div', null, 'shots');
  for (const row of rows) {
    const figure = el('figure');
    const image = el('img');
    image.src = `/api/screenshot/${row.screenshot_id}`;
    image.alt = `Captured page at ${row.website_domain}`;
    image.loading = 'lazy';
    const caption = el('figcaption');
    caption.append(link(row.url, row.website_name || row.website_domain),
      el('div', new Date(row.retrieved_at).toLocaleString(), 'mono'));
    figure.append(image, caption);
    grid.append(figure);
  }
  return grid;
}

/* ── dataset ────────────────────────────────────────────────────────────── */
const COLUMNS = ['sl_no', 'company_name', 'legal_name', 'address', 'location', 'state_region', 'country',
  'postal_code', 'phone', 'email', 'website', 'linkedin_url', 'contact_page', 'industry', 'registration_id',
  'employee_count', 'company_size_band', 'revenue', 'founded_year', 'company_type',
  'business_model', 'parent_company', 'technologies', 'funding_total', 'last_funding',
  'certifications', 'operating_status',
  'posting_count', 'job_sources', 'government_verified', 'verification_tag', 'evidence_count', 'researched_at'];

async function loadDataset() {
  const rows = await (await fetch('/api/crm')).json();
  const table = $('dataset-table');
  table.replaceChildren();
  const head = el('thead'); const headRow = el('tr');
  for (const column of COLUMNS) headRow.append(el('th', pretty(column)));
  head.append(headRow); table.append(head);
  const body = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const column of COLUMNS) {
      const value = row[column];
      if (column === 'verification_tag') { const td = el('td'); td.append(tag(value)); tr.append(td); continue; }
      if (column === 'government_verified') {
        // An explicit TRUE/FALSE, never blank: we always know whether a
        // government page was captured, so this is not an unknown.
        const yes = value === true || value === 'true' || value === 't';
        const td = el('td', yes ? 'TRUE' : 'FALSE');
        td.title = yes
          ? 'A government register page was captured for this company'
          : 'No government register page was captured';
        tr.append(td); continue;
      }
      const blank = value === null || value === undefined || value === '';
      const td = el('td', blank ? '—' : String(value));
      if (blank) td.className = 'empty';
      td.title = blank ? 'No observed page published this value' : String(value);
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(body);
}

/* ── run ────────────────────────────────────────────────────────────────── */
async function startRun(visible, watch = false) {
  for (const id of ['run-headed', 'run-headless', 'run-watch']) $(id).disabled = true;
  const params = new URLSearchParams({
    country: $('run-country').value,
    // Watch mode is one company by design: the point is to see what the model
    // does, and sixteen visible browsers on a rented instance is neither
    // watchable nor affordable.
    limit: watch ? '1' : $('run-limit').value,
    concurrency: watch ? '1' : $('run-concurrency').value,
    visible: visible ? '1' : '0',
    watch: watch ? '1' : '0',
    notes: $('run-notes').value.trim(),
  });
  const response = await fetch(`/api/run?${params}`, { method: 'POST' });
  const body = await response.json().catch(() => ({}));
  // A rejected note must be shown in full: silently dropping guidance would let
  // someone believe the run followed instructions it never received.
  if (!response.ok) {
    $('run-state').textContent = body.error ?? 'Could not start a run.';
  } else if (watch) {
    $('run-state').textContent = 'Watching one company. The live view opens in a new tab.';
    // Opened after the run starts, so the display has a browser on it to show
    // rather than an empty grey desktop.
    if (watchUrl) window.open(watchUrl, '_blank', 'noopener');
  } else {
    $('run-state').textContent = visible
      ? 'Run started — a browser window should open.'
      : 'Run started headless; watch the log.';
  }
  loadOverview();
}
$('run-headed').onclick = () => startRun(true);
$('run-headless').onclick = () => startRun(false);
$('run-watch').onclick = () => startRun(true, true);
$('run-cancel').onclick = async () => {
  $('run-cancel').disabled = true;
  const response = await fetch('/api/run/cancel', { method: 'POST' });
  $('run-state').textContent = response.ok
    ? 'Cancelling — the current page finishes, the browser closes, and what was already saved is kept.'
    : 'Could not cancel.';
  loadOverview();
};

$('run-notes').oninput = () => {
  const length = $('run-notes').value.length;
  $('notes-count').textContent = `${length}/400`;
};

for (const control of ['filter-country', 'filter-tag']) $(control).onchange = loadCompanies;
$('filter-q').oninput = () => { clearTimeout(window.__q); window.__q = setTimeout(loadCompanies, 250); };

loadMachine();
loadOverview();
loadCompanies();
loadDuplicates();
loadRegistries();
setInterval(loadOverview, 4000);
// The machine identity never changes for the life of the server process, so
// this only refreshes uptime. A slow cadence keeps the instance-metadata probe
// off the hot path.
setInterval(loadMachine, 60000);
