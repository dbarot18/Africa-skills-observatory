import { createServer, request as httpRequest } from 'node:http';
import { randomBytes, timingSafeEqual as tse } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { pool, closePool } from '../src/db/pool';
import { migrate } from '../src/db/migrate';
import { closeOrphanedRuns } from '../src/db/repository';
import { checkNotes } from '../src/agent/notes';
import { resolveCredentials, isAuthorised, challengeHeaders, isLoopback, type Credentials } from './auth';
import { machine } from './machine';
import { headedIsPossible, virtualDisplay } from '../src/browser/display';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
loadEnv({ path: path.join(root, '..', '.env'), quiet: true });
loadEnv({ path: path.join(root, '.env'), override: true, quiet: true });

// PORT is what every container platform injects; RESEARCH_PORT stays as the
// local override so an existing habit keeps working.
const port = Number(process.env.PORT ?? process.env.RESEARCH_PORT ?? 3001);
// Loopback by default, so nothing about running this locally changes. A server
// sets RESEARCH_BIND=0.0.0.0, which is exactly the condition that makes
// credentials mandatory.
const bindHost = process.env.RESEARCH_BIND ?? '127.0.0.1';
// Throws when the server would otherwise be exposed without credentials. This
// runs at module load so the process dies before the port is ever opened — the
// refusal is worthless if it happens after the socket is listening.
let credentials: Credentials | null = null;
try {
  credentials = resolveCredentials(bindHost);
} catch (error) {
  // A stack trace buries the one sentence the operator needs to act on.
  console.error(`\n${error instanceof Error ? error.message : 'Invalid credential configuration'}\n`);
  process.exit(1);
}
// Only honour X-Forwarded-* when something in front is known to set them.
// Trusting them unconditionally would let any client forge its own scheme.
const trustProxy = process.env.TRUST_PROXY === '1';
const redact = (text: string) => text.replace(/(?:sk-|tml-)[\w-]+/g, '[redacted]');

/**
 * CSRF guard for state-changing requests.
 *
 * The original check compared Origin against `http://${host}` literally, which
 * is correct on a laptop and wrong the moment nginx terminates TLS in front:
 * the browser then sends `https://…` and every run request would 403. The
 * scheme is taken from X-Forwarded-Proto only when a proxy is trusted, so an
 * untrusted client cannot nominate its own.
 */
function sameOrigin(request: { headers: Record<string, string | string[] | undefined> }): boolean {
  const host = request.headers.host;
  if (typeof host !== 'string') return false;
  const origin = request.headers.origin;
  if (typeof origin !== 'string') return false;
  const forwarded = request.headers['x-forwarded-proto'];
  const scheme = trustProxy && typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : null;
  const allowed = scheme ? [`${scheme}://${host}`] : [`http://${host}`, `https://${host}`];
  return allowed.includes(origin);
}

let active: ChildProcess | undefined;
const runLog: string[] = [];

/**
 * Where noVNC listens, inside this container.
 *
 * It is reached ONLY through this server, and deliberately so. websockify has
 * no authentication of its own, so exposing 6080 directly — through the tunnel,
 * a security-group rule, or a second published port — would put an
 * unauthenticated remote desktop of a machine holding unreviewed research on
 * the internet. Proxying it here means the same basic auth guards the live
 * browser view as guards everything else.
 */
const VNC_PORT = Number(process.env.RESEARCH_VNC_PORT ?? 6080);

/**
 * Authenticates the noVNC WebSocket, which basic auth cannot reach.
 *
 * Regenerated on every restart and never persisted: it grants a view of a
 * screen, so a short life is a feature. It is handed out only by /api/machine,
 * which is itself behind the password.
 */
const watchToken = randomBytes(24).toString('hex');
const tokenMatches = (given: string | null): boolean => {
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(watchToken);
  return a.length === b.length && tse(a, b);
};

/**
 * Proxy /watch/* to noVNC.
 *
 * `watchUrl` has always pointed at /watch/, on the assumption that something in
 * front would route it. Nothing does: there is no nginx, and the tunnel
 * forwards a single port. The Watch button therefore opened a 404 — the run
 * started and the browser really was driving, but the operator saw nothing,
 * which reads as "Watch is broken".
 */
function proxyToVnc(
  request: import('node:http').IncomingMessage,
  response: import('node:http').ServerResponse,
  pathname: string,
): void {
  const upstream = httpRequest(
    {
      host: '127.0.0.1', port: VNC_PORT,
      // websockify serves noVNC at its root, so the /watch prefix is ours and
      // must come off before the request is forwarded.
      path: pathname.replace(/^\/watch/, '') || '/',
      method: request.method,
      headers: { ...request.headers, host: `127.0.0.1:${VNC_PORT}` },
    },
    upstreamResponse => {
      // Upstream headers are passed through verbatim. This server's normal CSP
      // forbids inline styles and scripts, and noVNC uses both; applying it to
      // a proxied page would render a blank screen with only console errors to
      // explain it.
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    });
  upstream.on('error', () => {
    if (!response.headersSent) {
      response.writeHead(502, { 'content-type': 'application/json' });
    }
    response.end(JSON.stringify({ error: 'The live browser view is not running on this host.' }));
  });
  request.pipe(upstream);
}

const ASSETS: Record<string, string> = {
  '/': 'index.html', '/index.html': 'index.html',
  '/app.js': 'app.js', '/styles.css': 'styles.css',
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
};

async function overview() {
  const [companies, leads, evidence, runs] = await Promise.all([
    pool().query(`SELECT research_state, count(*)::int AS n FROM research.company GROUP BY 1`),
    pool().query(`SELECT stage, status, count(*)::int AS n FROM research.lead GROUP BY 1,2`),
    pool().query(`SELECT kind, count(*)::int AS n FROM research.observation GROUP BY 1`),
    pool().query(`SELECT id, started_at, finished_at, model, companies FROM research.run ORDER BY started_at DESC LIMIT 5`),
  ]);
  const tags = await pool().query(`SELECT verification_tag, count(*)::int AS n FROM research.crm_record GROUP BY 1`);
  // Total candidate companies — the denominator research is measured against.
  //
  // `Job` is the source of truth where it exists, but it lives only in the
  // production database and in a developer's local Postgres. A deployed
  // instance runs against its own Postgres, which holds research.* and no Job
  // table at all, and querying it there threw `relation "Job" does not exist`
  // — a 500 that took down the ENTIRE overview, not just this number.
  //
  // So the presence of the table is checked rather than assumed, and the
  // fallback counts the registered companies instead. Both are real
  // measurements; `source` says which one, because "2,835 companies" means
  // something different depending on the answer.
  const hasJobTable = (await pool().query<{ present: boolean }>(
    `SELECT to_regclass('public."Job"') IS NOT NULL AS present`)).rows[0].present;
  const inventory = hasJobTable
    ? await pool().query(`
        SELECT count(*)::int AS companies, sum(postings)::int AS postings FROM (
          SELECT lower(regexp_replace(company, '[^a-zA-Z0-9]+', ' ', 'g')) AS name, country, count(*) AS postings
          FROM "Job"
          WHERE company !~* '^(unknown|n/?a|confidential|not specified|anonymous employer|confidential company)$'
          GROUP BY 1, 2) grouped`)
    // Placeholder employer names were already excluded when the seed was built,
    // so no second filter is needed here.
    : await pool().query(`
        SELECT count(*)::int AS companies, COALESCE(sum(posting_count), 0)::int AS postings
        FROM research.company`);
  const screenshots = await pool().query(`SELECT count(*)::int AS n, COALESCE(sum(byte_size),0)::bigint AS bytes FROM research.screenshot`);
  // How long a company actually took, measured from its own action trace rather
  // than guessed. Falls back to a conservative default until there is history.
  const pace = await pool().query<{ seconds: number | null }>(`
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds)::float AS seconds FROM (
      SELECT EXTRACT(EPOCH FROM max(at) - min(at)) AS seconds
      FROM research.agent_action WHERE company_id IS NOT NULL
      GROUP BY company_id, run_id HAVING count(*) > 2) per_company`);
  return {
    states: Object.fromEntries(companies.rows.map(r => [r.research_state, r.n])),
    tags: Object.fromEntries(tags.rows.map(r => [r.verification_tag, r.n])),
    evidence: Object.fromEntries(evidence.rows.map(r => [r.kind, r.n])),
    leads: leads.rows,
    screenshots: { count: screenshots.rows[0].n, bytes: Number(screenshots.rows[0].bytes) },
    inventory: {
      companies: inventory.rows[0].companies ?? 0,
      postings: inventory.rows[0].postings ?? 0,
      // 'job_table' is the live posting database; 'seed' is the frozen employer
      // list this instance was shipped with. The figures are not interchangeable.
      source: hasJobTable ? 'job_table' : 'seed',
    },
    secondsPerCompany: Math.round(pace.rows[0]?.seconds ?? 90),
    measuredPace: pace.rows[0]?.seconds != null,
    runs: runs.rows,
    active: Boolean(active),
    log: runLog.slice(-80).join(''),
  };
}

async function companies(country: string | null, tag: string | null, query: string | null) {
  const result = await pool().query(
    `SELECT company_id, company_name, country, posting_count, verification_tag, research_state,
            evidence_count, website, lead_stage, lead_status, lead_score, researched_at
     FROM research.crm_record
     WHERE ($1::text IS NULL OR country = $1)
       AND ($2::text IS NULL OR verification_tag = $2)
       AND ($3::text IS NULL OR company_name ILIKE '%' || $3 || '%')
     ORDER BY country, company_name`,
    [country, tag, query]);
  return result.rows;
}

async function company(id: string) {
  const [record, facts, obs, risks, contacts, trace] = await Promise.all([
    pool().query(`SELECT * FROM research.crm_record WHERE company_id = $1`, [id]),
    pool().query(`SELECT field, value, quote, observation_id FROM research.fact WHERE company_id = $1 ORDER BY field`, [id]),
    pool().query(`SELECT id, url, website_name, website_domain, kind, access_barrier, retrieved_at, screenshot_id,
                         left(page_text, 20000) AS page_text, length(page_text) AS text_length
                  FROM research.observation WHERE company_id = $1 ORDER BY retrieved_at`, [id]),
    pool().query(`SELECT kind, quote, observation_id FROM research.risk_signal WHERE company_id = $1`, [id]),
    pool().query(`SELECT c.kind, c.value, c.quote, c.observation_id FROM research.lead_contact c
                  JOIN research.lead l ON l.id = c.lead_id WHERE l.company_id = $1`, [id]),
    pool().query(`SELECT at, actor, event, url, action FROM research.agent_action WHERE company_id = $1 ORDER BY at LIMIT 200`, [id]),
  ]);
  if (!record.rows.length) return null;
  return { record: record.rows[0], facts: facts.rows, observations: obs.rows, risks: risks.rows, contacts: contacts.rows, trace: trace.rows };
}

const CSV_COLUMNS = ['sl_no','company_name','legal_name','address','headquarters_address','address_locality',
  'location','state_region','country','postal_code',
  'phone','foreign_phone','email','website','linkedin_url','contact_page','industry','description','registration_id',
  'employee_count','company_size_band','revenue','founded_year','company_type','business_model',
  'parent_company','technologies','funding_total','last_funding','certifications','operating_status','posting_count',
  'job_sources','government_verified','verification_tag','evidence_count','government_evidence_count',
  'evidence_urls','evidence_screenshot_ids','primary_evidence_quote',
  'risk_signals','researched_at','model','scam_free'];

function csv(rows: Record<string, unknown>[]): string {
  const escape = (value: unknown) => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [CSV_COLUMNS.join(','), ...rows.map(row => CSV_COLUMNS.map(c => escape(row[c])).join(','))].join('\n');
}

const server = createServer(async (request, response) => {
  const send = (status: number, body: string | Buffer, type = 'application/json', extra: Record<string, string> = {}) => {
    response.writeHead(status, {
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      // Google Fonts is allowed for the serif/mono display faces. If it is
      // unreachable the stacks fall back to Georgia and a system mono, so the
      // interface stays correct offline.
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      ...extra,
    });
    response.end(body);
  };
  try {
    const url = new URL(request.url ?? '/', `http://localhost:${port}`);

    // A load balancer or platform health check arrives with no credentials and
    // often an unexpected Host, so it is answered before either gate. It
    // reveals only whether the database is reachable.
    if (request.method === 'GET' && url.pathname === '/healthz') {
      try {
        await pool().query('SELECT 1');
        return send(200, JSON.stringify({ ok: true, database: 'reachable' }));
      } catch {
        return send(503, JSON.stringify({ ok: false, database: 'unreachable' }));
      }
    }

    if (credentials) {
      if (!isAuthorised(request, credentials)) return send(401, '{"error":"Authentication required"}',
        'application/json', challengeHeaders());
    } else if (!isLoopback(bindHost)) {
      // Unreachable: resolveCredentials() throws at startup in this case. Kept
      // as a belt-and-braces refusal so a future refactor cannot quietly turn
      // the fail-closed rule into a fail-open one.
      return send(500, '{"error":"Misconfigured: no credentials on a network-reachable server"}');
    } else if (![`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(request.headers.host ?? '')) {
      // Loopback-only mode keeps the original Host check: without credentials
      // this is the only thing preventing a DNS-rebinding client from reading
      // the data through a browser on this machine.
      return send(403, '{}');
    }

    // The live browser view. Placed after the auth gate above, so noVNC —
    // which has no authentication of its own — inherits this server's.
    if (url.pathname === '/watch' || url.pathname.startsWith('/watch/')) {
      return proxyToVnc(request, response, url.pathname);
    }

    if (request.method === 'GET' && ASSETS[url.pathname]) {
      const file = ASSETS[url.pathname];
      return send(200, await readFile(path.join(here, file)), TYPES[path.extname(file)]);
    }
    // Branding assets. The filename charset is restricted and there is no path
    // separator, so this cannot escape web/assets.
    if (request.method === 'GET' && /^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname)) {
      const name = url.pathname.slice('/assets/'.length);
      const type = TYPES[path.extname(name)];
      if (!type || name.includes('..')) return send(404, '{}');
      try {
        return send(200, await readFile(path.join(here, 'assets', name)), type,
          { 'cache-control': 'private, max-age=600' });
      } catch { return send(404, '{}'); }
    }
    if (request.method === 'GET' && url.pathname === '/api/overview') return send(200, JSON.stringify(await overview()));
    if (request.method === 'GET' && url.pathname === '/api/companies') {
      return send(200, JSON.stringify(await companies(
        url.searchParams.get('country'), url.searchParams.get('tag'), url.searchParams.get('q'))));
    }
    if (request.method === 'GET' && url.pathname.startsWith('/api/company/')) {
      const id = url.pathname.slice('/api/company/'.length);
      if (!/^[a-f0-9]{24}$/.test(id)) return send(400, '{}');
      const found = await company(id);
      return found ? send(200, JSON.stringify(found)) : send(404, '{}');
    }
    if (request.method === 'GET' && url.pathname === '/api/machine') {
      return send(200, JSON.stringify(await machine(watchToken)));
    }
    if (request.method === 'GET' && url.pathname === '/api/registries') {
      // Coverage is a property of the registers, not of a run, so it is served
      // from the verified constants rather than from research output.
      const { REGISTRIES, UNVERIFIED } = await import('../src/agent/registries');
      return send(200, JSON.stringify({
        working: REGISTRIES.filter(r => r.status === 'open'),
        blocked: REGISTRIES.filter(r => r.status === 'protected'),
        missing: Object.entries(UNVERIFIED)
          .map(([country, reason]) => ({ country, reason }))
          .sort((a, b) => a.country.localeCompare(b.country)),
      }));
    }
    if (request.method === 'GET' && url.pathname === '/api/duplicates') {
      // Company identity is normalized name + country, so "absa" and "Absa
      // Group" are two identities and each would be researched and billed
      // separately. These are CANDIDATES for a human to judge, never an
      // automatic merge: "Standard Bank" and "Standard Bank Group" may well be
      // different legal entities, and merging them would destroy provenance.
      const rows = await pool().query(`
        WITH norm AS (
          SELECT id, company_name, country, posting_count, research_state,
                 regexp_replace(lower(company_name), '[^a-z0-9]+', ' ', 'g') AS n
          FROM research.company
        ), stripped AS (
          SELECT *, btrim(regexp_replace(n,
            '\\y(group|holdings?|limited|ltd|plc|inc|llc|company|co|international|africa|kenya|nigeria|ghana|sa|pty)\\y',
            '', 'g')) AS core
          FROM norm
        )
        SELECT a.country, a.core,
               json_agg(json_build_object('id', a.id, 'name', a.company_name,
                 'postings', a.posting_count, 'state', a.research_state)
                 ORDER BY a.company_name) AS members
        FROM stripped a
        WHERE length(a.core) >= 4
        GROUP BY a.country, a.core
        HAVING count(*) > 1
        ORDER BY count(*) DESC, a.country
        LIMIT 300`);
      return send(200, JSON.stringify(rows.rows));
    }
    if (request.method === 'GET' && url.pathname === '/api/crm') {
      const rows = await pool().query(`SELECT * FROM research.crm_record ORDER BY country, company_name`);
      return send(200, JSON.stringify(rows.rows));
    }
    if (request.method === 'GET' && url.pathname === '/api/crm.csv') {
      const rows = await pool().query(`SELECT * FROM research.crm_record ORDER BY country, company_name`);
      return send(200, csv(rows.rows), 'text/csv; charset=utf-8',
        { 'content-disposition': 'attachment; filename="company-crm.csv"' });
    }
    if (request.method === 'GET' && url.pathname.startsWith('/api/screenshot/')) {
      const id = url.pathname.slice('/api/screenshot/'.length);
      if (!/^[0-9a-f-]{36}$/.test(id)) return send(400, '{}');
      const row = await pool().query<{ bytes: Buffer; sha256: string; content_type: string }>(
        'SELECT bytes, sha256, content_type FROM research.screenshot WHERE id = $1', [id]);
      if (!row.rows.length) return send(404, '{}');
      const shot = row.rows[0];
      if (request.headers['if-none-match'] === `"${shot.sha256}"`) { response.writeHead(304); return response.end(); }
      return send(200, shot.bytes, shot.content_type, { etag: `"${shot.sha256}"`, 'cache-control': 'private, max-age=3600' });
    }
    if (request.method === 'POST' && url.pathname === '/api/run/cancel') {
      if (!sameOrigin(request)) return send(403, '{}');
      if (!active) return send(409, '{"error":"No run is in progress"}');
      // SIGTERM lets the child close its browser and finish the company it is on;
      // SIGKILL after a grace period so a wedged browser cannot block forever.
      const child = active;
      child.kill('SIGTERM');
      runLog.push('\n[cancel] stopping the run…\n');
      setTimeout(() => { if (!child.killed) child.kill('SIGKILL'); }, 10_000);
      return send(202, '{"cancelling":true}');
    }
    if (request.method === 'POST' && url.pathname === '/api/run') {
      if (!sameOrigin(request)) return send(403, '{}');
      if (active) return send(409, '{"error":"A run is already in progress"}');
      const country = url.searchParams.get('country');
      // Capped at the full inventory, not an arbitrary 50: with a worker pool a
      // large batch is a time question, which the UI states up front, not a
      // correctness question.
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 1) || 1, 1), 5000);
      let concurrency = Math.min(Math.max(Number(url.searchParams.get('concurrency') ?? 4) || 4, 1), 16);

      // Watch mode: a visible run the operator can see through noVNC.
      //
      // Forced to ONE lane. Headed Chrome costs roughly double the wall clock
      // and double the memory of headless, so sixteen visible lanes would both
      // thrash the instance and make the screen useless to watch. Capping it
      // here rather than trusting the UI means a hand-built request cannot
      // start sixteen visible browsers on a rented machine.
      const watch = url.searchParams.get('watch') === '1';
      const visible = watch || url.searchParams.get('visible') === '1';
      if (watch) concurrency = 1;
      if (visible) {
        const headed = headedIsPossible();
        if (!headed.ok) return send(409, JSON.stringify({ error: headed.reason }));
      }
      // Rejected notes fail the run rather than being silently dropped, so the
      // operator knows their guidance was not applied.
      const checked = checkNotes(url.searchParams.get('notes'));
      if (!checked.ok) return send(400, JSON.stringify({ error: checked.reason }));

      runLog.length = 0;
      const argv = [ '--import', 'tsx', path.join(root, 'run.ts'), 'research',
        '--limit', String(limit), '--concurrency', String(concurrency), '--steps', '12' ];
      if (country && country !== 'all') argv.push('--country', country);
      if (checked.notes) argv.push('--notes', checked.notes);
      // Without this the child launches Chrome headless and nothing appears on
      // screen, which reads as "the run did not start".
      if (visible) argv.push('--visible');
      // DISPLAY is given to the CHILD only, never set on this process: the UI
      // server may also be running a headless backfill, and a stray DISPLAY
      // would silently make those browsers headed too.
      const display = visible ? virtualDisplay() : null;
      active = spawn(process.execPath, argv, {
        // `root`, NOT its parent.
        //
        // The child is launched with `node --import tsx`, and Node resolves
        // `tsx` from the working directory upwards. On a laptop root is
        // "computer use" and its parent is the repository root, which happens
        // to hold node_modules — so the parent worked by accident. In the
        // container root is /app and the parent is /, which has no
        // node_modules at all, so every run spawned from the UI died instantly
        // with "Cannot find package 'tsx' imported from /".
        //
        // root is correct in both: /app has node_modules directly, and from
        // "computer use" Node walks up to the repository root's.
        cwd: root,
        env: display ? { ...process.env, DISPLAY: display } : process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const stream of [active.stdout, active.stderr]) stream?.on('data', data => runLog.push(redact(String(data))));
      active.on('close', () => { active = undefined; });
      active.on('error', () => { active = undefined; });
      return send(202, JSON.stringify({ started: true, watch, concurrency }));
    }
    send(404, '{}');
  } catch (error) {
    send(500, JSON.stringify({ error: redact(error instanceof Error ? error.message : 'Request failed') }));
  }
});

/**
 * noVNC's actual video stream is a WebSocket, which the HTTP proxy above does
 * not carry — without this the page loads and then sits at "Connecting…"
 * forever, which looks like a broken display rather than a missing route.
 *
 * Browsers cannot set headers on a WebSocket handshake, but they DO replay
 * cached HTTP Basic credentials for the same origin, so the same check applies
 * here as everywhere else. A socket that fails it is destroyed rather than
 * silently downgraded.
 */
server.on('upgrade', (request, socket, head) => {
  const path = request.url ?? '/';
  if (!path.startsWith('/watch')) return socket.destroy();
  // Either proves the caller is already inside: the token because only an
  // authenticated /api/machine call yields it, or real credentials on the rare
  // client that does send them.
  const token = new URL(path, 'http://localhost').searchParams.get('token');
  const allowed = tokenMatches(token) || (credentials ? isAuthorised(request, credentials) : true);
  if (!allowed) {
    socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return;
  }

  const upstream = httpRequest({
    host: '127.0.0.1', port: VNC_PORT,
    path: path.replace(/^\/watch/, '') || '/',
    method: request.method,
    headers: { ...request.headers, host: `127.0.0.1:${VNC_PORT}` },
  });
  upstream.on('upgrade', (upstreamResponse, upstreamSocket, upstreamHead) => {
    const lines = Object.entries(upstreamResponse.headers)
      .map(([key, value]) => `${key}: ${value}`).join('\r\n');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines}\r\n\r\n`);
    if (upstreamHead?.length) socket.unshift(upstreamHead);
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
    upstreamSocket.on('error', () => socket.destroy());
    socket.on('error', () => upstreamSocket.destroy());
  });
  upstream.on('error', () => socket.destroy());
  if (head?.length) upstream.write(head);
  upstream.end();
});

async function start() {
  await migrate(console.error);
  // Only runs whose process is actually gone: a run started from the CLI keeps
  // going across a UI restart and must not be marked finished underneath it.
  const orphaned = await closeOrphanedRuns();
  if (orphaned) console.error(`[db] closed ${orphaned} orphaned run(s)`);
  server.listen(port, bindHost, () => {
    const shown = isLoopback(bindHost) ? `http://localhost:${port}` : `${bindHost}:${port}`;
    console.log(`Employer Verification UI: ${shown}`);
    console.log(`  auth: ${credentials ? 'basic (required)' : 'none — loopback only'}`
      + ` · proxy headers: ${trustProxy ? 'trusted' : 'ignored'}`
      + ` · display: ${virtualDisplay() ?? 'none (headless only)'}`);
  });
}
process.on('SIGINT', () => { server.close(); void closePool().finally(() => process.exit(0)); });
void start().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
