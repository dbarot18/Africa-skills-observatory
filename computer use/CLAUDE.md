# Company research — `computer use/`

A browser-driving research agent. It takes hiring companies out of the `Job`
table, drives a real Chrome to find each company's own website, directories,
registries and public LinkedIn company page, captures a screenshot of every page
it reaches, and stores quoted, evidence-backed facts and contact details in Postgres.

Nothing here writes to `Job`, and nothing outside this folder is modified.

## Run it

```sh
node --import tsx "computer use/run.ts" doctor          # check model, browser, database
node --import tsx "computer use/run.ts" migrate         # create/update the research schema
node --import tsx "computer use/run.ts" sync            # register every company from Job
node --import tsx "computer use/run.ts" inventory       # summarise companies found in Job
node --import tsx "computer use/run.ts" research --name "Techno Brain" --visible
node --import tsx "computer use/web/server.ts"          # UI on http://localhost:3001
node --import tsx --test "computer use/tests/"*.test.ts
```

Flags: `--country <name>` `--limit <n>` `--concurrency <n>` `--steps <n>`
`--visible` `--no-save` `--refresh` `--company <id>` `--name <text>`.

## The model

`deepseek-v4-1-flash` (DeepSeek) on the ASU Research Computing gateway
(`https://openai.rc.asu.edu/v1`): the same API, key and model the dashboard and
learning paths use. `RESEARCH_API_KEY`, `RESEARCH_BASE_URL` and `RESEARCH_MODEL`
win when set (this app's own override, and what the AWS deployment sets);
otherwise the shared `LP_ASSISTANT_*` variables from the repository-root `.env`
apply. A blank value counts as unset.

Until 2026-12-14 this app ran `qwen38-27b` on a key of its own. The gateway now
refuses that key ("Key is blocked"), which is part of why all three apps share one.

**Every constraint below was measured against the live gateway. Re-measure before
relaxing one — none of them are stylistic.** The rows were measured on
`qwen38-27b`. DeepSeek was measured on 2026-12-14 and is more permissive in two of
them; the code keeps the stricter behaviour, which works on both.

| Behaviour | Why it matters |
|---|---|
| Forced `tool_choice: {type:'function'}` → **HTTP 500** (DeepSeek: 200, the call returned with `finish_reason: "stop"`) | Only `"auto"` is sent, so the loop must tolerate a turn with no tool call. It nudges instead of failing. |
| `response_format: json_schema` → **HTTP 500** (DeepSeek: 200) | All structured output comes from **tool-call arguments**. Never add response_format. |
| `max_tokens` below 2000 → `finish_reason: "length"`, no tool call | These are reasoning models; they spend the budget thinking. A truncated thought looks exactly like a refusal. `MIN_MAX_TOKENS` enforces this at the client boundary. |
| `inkling-small` rejects images: *"is not a multimodal model"* | It cannot drive a screenshot loop. `qwen38-27b` and `deepseek-v4-1-flash` do both vision and tool calls: DeepSeek named both halves of a two-colour test image it could not have guessed. |
| Multi-image prompts work (DeepSeek too: two screenshots in different turns) | The old OpenAI-Responses one-image workaround (`computerInput()`) was deleted, not ported. |

Other models measured: `qwen3-235b-a22b-*`, `qwen35-122b-a10b` and
`qwen-agentworld-35b-a3b` are **not** multimodal ("At most 0 image(s)").
`qwen36-35b-a3b`, `qwen35-35b-a3b`, `qwen3-vl-32b-instruct` and `glm-4-5v` are.

## The three kinds of captured page

This distinction is the core of the whole design. Collapsing it silently turns a
search snippet into a company fact.

- **`company_evidence`** — the company's own site, a directory, a registry, a
  LinkedIn `/company/` page. Only these can support a fact.
- **`discovery_proof`** — Bing and DuckDuckGo captures. Stored and displayed as
  proof of *where a link was found*. `isEvidencePage()` rejects them, so they can
  never ground a fact. Google is blocked outright.
- **`blocked`** — an access barrier. This means **unknown**, never "the company
  does not exist". A block is recorded against the source, with its screenshot.

## Non-negotiable rules

These are enforced in code and asserted in `tests/`:

1. **Never fabricate.** No observed page published a value → NULL, plus a recorded
   limitation. Not zero, not an estimate, not inferred from a neighbouring field.
   `parseAddress()` returns a postal code only from an address string that
   contains one; a city never implies a state or a postal code.
2. **Never invent a URL.** A host must be discovered in an observed page link
   before it can be visited; `createDiscoveryBrowser()` refuses anything else.
3. **Every fact carries a verbatim quote**, the observation it came from, and a
   real screenshot. `groundedFacts()` discards anything failing that, including
   the model's own confident assertions.
4. **A URL-valued field must belong to the page that vouches for it**, so a
   directory cannot nominate an arbitrary domain as a company's official site.
5. **NULL ≠ zero, and blocked ≠ absent.** Three distinct states, kept distinct.
6. **`scam_free` is permanently NULL** and has a database CHECK constraint saying
   so. This is an evidence dataset, not a fraud-labelled ground truth. A company
   with a quoted concern is `risk_flagged` and needs human review — that is not a
   finding of fraud. A company with none is "no risk signals observed", which is
   not a clean bill of health.

## How the model interacts

The model never supplies coordinates. It emits **semantic** tool calls —
`search_register({name})`, `click({text})` — and the harness turns them into
**real** input through Chrome DevTools: `keyboard.type()` with 45-105 ms
per-character delays, and a genuine `element.click()`. A coordinate path exists
in `act()` but no tool exposes it.

That split is a safety property, not a style choice. Because the target is
addressed by text, `clickText()` can refuse any element labelled
login / sign in / pay / checkout / upload / delete **in code**. With raw pixels
you cannot know what you are clicking, so the only guard would be the prompt —
and a prompt is not a guarantee. It is the same principle as the grounding gate:
the model proposes, deterministic code disposes.

### Injected page scripts must be strings, not functions

`page.evaluateOnNewDocument(fn)` serialises `fn` with `toString()`. esbuild
(inside tsx) rewrites `const draw = () => {}` into `__name(() => {}, "draw")` to
preserve function names, so that helper call travels into the page, where
`__name` does not exist. The whole script then dies with
**"ReferenceError: __name is not defined"** — silently, because it runs at
document-start with nobody listening, and the only symptom is a feature that
simply never appears.

`showCursor()` is therefore injected as a **string** (`CURSOR_SCRIPT`).
`applyStealth()` survives as a function only because it happens to define no
named arrow consts; if you add one there, move it to a string too.

### Watching a visible run

CDP dispatches input straight into the page, so the OS pointer never moves: a
visible run looks like it types by magic. Moving the real pointer would mean
seizing the operator's mouse. Instead `showCursor()` paints a red ring that
follows the synthetic coordinates and flashes on click — visible runs only, and
removed from the DOM immediately before every capture so it can never appear in
stored evidence.

## The hybrid interaction model

Semantic first, coordinates as the fallback:

| Tool | Addresses by | Use |
|---|---|---|
| `click({text})` | visible text | anything with a label |
| `search_register({name})` | the page's own search box | company registers |
| `click_at({x, y, expect})` | pixels, 1280x800 | icons, canvases, custom widgets |
| `type_text({text, submit})` | current focus | filling a field reached by coordinate |
| `scroll_page({direction})` | — | bring more into view first |

Coordinates were added because a register's submit control is often an unlabelled
magnifier icon. qwen reaches for them on its own: on CAC it ran
`look_at_screenshot → click_at (field) → type_text → click_at (magnifier)`.

**A coordinate click is held to the same refusals as a text click.** `targetAt()`
resolves the element under the point first and refuses password fields, file
inputs, and anything labelled login / sign in / pay / checkout / upload / delete.
Without that, adding pixels would have quietly removed the guarantee that the
semantic path gives — the prompt is not a substitute. `click_at` also reports
what it actually hit, so a misaimed click is visible rather than silently landing
on the wrong element.

## Browser conduct

`src/browser/stealth.ts` removes automation *tells* — `navigator.webdriver`,
absent plugins, SwiftShader WebGL, missing `window.chrome` — and paces actions
like a person. It does **not** solve CAPTCHAs or forge Cloudflare clearance
tokens, and it never logs in, submits a form, pays, downloads, or contacts
anyone. A challenge it cannot pass is recorded as a barrier and routed around.

Navigation is restricted to an allowlist that only grows from observed links.
Subresources (CSS, fonts, images) are allowed from any host that resolves to a
public address — blocking them made pages render broken, which ruined the
screenshot as evidence *and* made the client look more automated, not less.

## The UI

Plain HTML/CSS/JS served by `web/server.ts` — no build step, which is why the
design system is expressed in hand-written CSS custom properties rather than
Tailwind. Four views: Overview, Companies, Dataset, Run.

**Minimalist Monochrome.** Pure black and white; serif (Playfair Display /
Source Serif 4) as the primary visual element; JetBrains Mono for metadata; zero
border radius; no shadows. Google Fonts is allowed in the CSP, and the stacks
fall back to Georgia and a system mono so the interface is correct offline.

Because there is no colour, **status is carried by fill, border weight and a
leading glyph** — a filled chip for verified, a 2px outline for partial, a light
outline for not-researched, `△` for risk and `⊘` for blocked. That survives
greyscale printing and colour-blindness, which a colour-coded scheme does not.

`run sync` registers all ~2,835 companies as `not_researched` so the Companies
view lists the whole population grouped by country, not only the researched few.
Re-running it refreshes posting counts and never disturbs existing research.

**Runs are concurrent** (`src/queue.ts`, default 4 lanes, UI offers up to 12).
Each lane drives its own browser; a single shared `HostRateLimit` keeps them from
arriving at one host together. There is no resume — a crash loses in-flight
companies, and whatever finished is already committed.

**A company is researched once.** A run skips anything that already reached a
conclusion — `evidence_collected`, `unresolved` or `blocked` — unless
`--refresh`, and the UI never passes `--refresh`, so from the interface a stored
result can never be re-spent.

`failed` is deliberately excluded from that block: a failure means the run
errored or was cancelled before concluding anything, so no evidence was stored
and blocking a retry would strand the company forever. A cancelled company that
captured nothing is not persisted at all, and `clearEmptyFailures()` releases any
evidence-less failure at the start of the next run. `--company <id>` always wins, so one company can be re-run
deliberately. The UI's largest option is literally every remaining company; at
the measured pace that is ~28 h on 4 lanes, which the estimate states up front
rather than hiding behind a cap.

The run estimate is the **median seconds per company measured from previous
runs' own action traces** (`research.agent_action`), not a guess; it falls back
to 90s until there is history.

The Run view shows the process log only. There is no live screenshot panel.

Cancelling sends SIGTERM, which aborts the agent loop's `AbortSignal` so the
browser closes and already-saved companies are kept; SIGKILL follows after 10s
if the child is wedged. Interrupted runs are closed out on server start, so a
killed run never reads as "running" forever.

## Layout

```
run.ts                   CLI: doctor · migrate · inventory · research
src/model/client.ts      ASU gateway client; encodes the measured constraints
src/agent/loop.ts        the tool loop; classify() decides page kind
src/agent/{tools,prompt}.ts
src/browser.ts           Chrome launch, allowlist, capture, actions
src/browser/stealth.ts   fingerprint hardening, pacing, per-host rate limit
src/research-browser.ts  search engines, link decoding, host discovery
src/company-profile.ts   isEvidencePage() + groundedFacts() — the grounding gate
src/contacts.ts          business contact extraction from captured pages
src/employers.ts         company identity from the Job table
src/crm/leads.ts         lead derivation, scoring, address parsing
src/db/                  pool, forward-only migrations, repository
web/                     the UI (server + index.html + app.js + styles.css)
web/legacy/              reference copy of the pre-Postgres dashboard; not executed
```

## Government registers

`src/agent/registries.ts` names the official company register for each country
the model researches. **Every host in that file responded to a real request
before being written down** (rule 2). Countries whose register could not be
reached are listed in `UNVERIFIED` with the reason and are deliberately *not*
given to the model — naming a dead host would send it hunting a page that does
not exist, and the gap stays attributable instead of silently absent.

`status: 'protected'` (Kenya's `brs.ecitizen.go.ke`) means the register exists
and a human can use it, but it refuses automated browsers. The model is told to
expect that and to record a block as a limitation, never as the company being
unregistered.

A register is written by the state rather than by the company, so an observation
from a government domain is the strongest identity evidence available.
`isGovernmentDomain()` recognises the African TLD conventions (`.gov.ng`,
`.go.ke`, `.gov.za`, `.gouv.*`) plus the verified registry hosts that sit on
non-government domains (`pacra.org.zm`, `www.cipa.co.bw`, `companies.govmu.org`).
Such observations set `observation.is_government`.

**But visiting a register is not verification.** `is_government` is a property of
the *page*; `registry_verified` requires a government page that actually produced
a quoted fact about this company. Every government capture before that rule
grounded zero facts and did not even name the company — they were landing pages
and empty search forms — yet two companies were tagged `registry_verified` purely
for having been there. Registers are search forms, so the model has to work the
form and reach a record. It now does: AIICO Capital is `registry_verified` off a
CAC record quoting `AIICO CAPITAL LIMITED / RC - 335978`.

Two blocks had to be lifted to get there, and both were mine:

- **Non-GET was blocked outright.** Modern registers are single-page apps whose
  search is an XHR **POST** to their own API — CAC posts to
  `authapp.cac.gov.ng/name_similarity_app/api/public_search/search`. The typed
  query went nowhere, so the register looked like it simply held no record. A
  non-navigation POST to a government host is now permitted; navigation POSTs (a
  real form submission) are still refused, and the only text the model can type
  is a company name.
- **CORS preflights were blocked.** An `OPTIONS` carries no body and cannot
  change anything — it only asks whether a later request would be allowed.
  Blocking it bought no safety and broke every cross-origin call a page makes.

Submission clicks the form's **own button**, found relative to the input so a
stray "Login" elsewhere is never hit, and only falls back to Enter. CAC's SPA
ignores Enter entirely, which is why pressing it left the query sitting in the
box looking like an empty result.

## Two panels, two units

Overview's left panel counts **companies** by verification state; the right counts
**pages** by kind. The chips look identical, so "63 blocked" was read as 63
companies when it meant 63 pages. Both panels now name their unit in a kicker
above the heading, and the page legend spells out "pages that can support a fact".

A *company* is `blocked` only when **every** page it reached refused the browser.

## Search engines soft-refuse us

Bing answers an automated client with a results-less SERP: ~87 characters of
"Skip to content / Accessibility Feedback / All Search Images Videos Maps News"
and nothing else. No CAPTCHA, no error — it reads as a blank render when it is a
refusal. 47 of 63 early "blocked" pages were this.

`isResultlessSearchPage()` classifies it as `denied` rather than `empty`, and the
opening search now falls back Bing → DuckDuckGo automatically rather than handing
the model a dead SERP. `navigate()` also waits for the body to carry real text
before judging a page, since `domcontentloaded` fires before a SERP paints.

## Duplicate employers are surfaced, never merged

Identity is normalized name + country, so "Proten", "Proten International" and
"Proten International Limited" are three identities, each researched and billed
separately. `/api/duplicates` groups them by a name core with corporate suffixes
stripped, and the Overview shows them as **candidates for a human**.

Nothing is merged automatically, and it should stay that way: "Standard Bank" and
"Standard Bank Group" may genuinely be different legal entities, and a merge
would destroy the provenance of each one's evidence. The current data has ~70
such groups covering ~146 employers, including source-data damage like
"Company : Sanlam".

## Surviving a full run

A full inventory is ~2,825 companies and tens of thousands of model calls over
roughly a day. Measured at 8-way concurrency over 12 companies: **zero gateway
errors**, 113-285 s per company.

The client already retries 429 and 5xx with exponential backoff. On top of that
the runner trips a **circuit breaker**: `RESEARCH_GATEWAY_FAILURE_LIMIT`
(default 5) consecutive failures that captured no pages and look like transport
or gateway errors abort the run with exit code 75. Without it an outage would
march through every remaining company marking each one failed — burning the
queue to record nothing but our own downtime. Any success resets the counter, so
ordinary one-off errors are absorbed by the retries. Companies not reached stay
`not_researched` and remain eligible.

## Operator notes

The Run view takes free-text **research notes** (`--notes`, 400 chars) — a hint
about where to look: a trading name, a parent company, a registry worth trying.
They are stored on the run row for audit and rendered into the model's **first
user turn**, fenced and explicitly subordinate. Never the system prompt.

The guarantee that they cannot do damage is **architectural, not textual**:

- `groundedFacts()` runs deterministically *after* the model answers, so no
  instruction can make an unquoted claim survive.
- The browser only visits hosts it observed in a page link, refuses non-GET,
  denies downloads, and validates every action — none of which is reachable by
  text in a prompt.

`checkNotes()` in `src/agent/notes.ts` is defence in depth on top of that: it
strips control characters (which could forge the `<<< >>>` fence), bounds the
length, and refuses text that tries to override instructions, redefine the
model's role, defeat a CAPTCHA, log in, carry credentials, or demand a
predetermined verdict. A refused note **fails the run with its reason shown** —
silently dropping guidance would let someone believe a run followed instructions
it never received.

## Two distinctions that keep getting collapsed

**A job advert is not corroboration.** A posting restates the employer's own
words on someone else's domain, so `isJobPosting()` rejects any URL shaped like a
single advert (`/jobs/<slug>`, `/listings/<slug>`, `/vacancies/<slug>`) on *any*
host. Matching the shape rather than keeping a list of boards is deliberate: an
unknown board (edomatch.com) was grounding a `legal_name` for a company with no
other web presence at all. A company's own bare `/careers` page is not a single
advert and stays admissible.

**"Blocked" means we could not look — not that we looked and found nothing.**
Status is `blocked` only when *every* captured page was a barrier. A run that
reached eight readable pages and still found nothing is `unresolved`, which is a
finding about the company rather than an excuse about our access.

## Known gaps

- A generic company name in `Job` ("A Digital Marketing Agency") is unfindable and
  burns the step budget before returning unresolved. Correct, but wasteful.
- Runs are not resumable: a crash mid-run loses in-flight companies. Chosen
  deliberately; revisit if runs get long.
- A run started from the CLI cannot be cancelled from the UI: the UI only holds a
  handle to the child it spawned itself.
- The page's CSP forbids inline styles, so a `style=""` attribute is silently
  dropped. Every one-off offset must be a real class (see the spacing utilities
  in `styles.css`).

## Deployment — AWS only

Full runbook in `DEPLOY.md`. Account **126679582787**, profile **`asu-ev`**,
us-east-1. The machine's `default` profile is a *different* account, so every
script refuses to run unless the caller's account matches.

**AWS is compute only.** Inference stays on the ASU gateway (`deepseek-v4-1-flash`
at `openai.rc.asu.edu`). No Bedrock, no AWS-hosted model. `doctor` on the instance
must still name the ASU endpoint.

### Three decisions that are easy to undo by accident

**No inbound ports.** Access is an SSM Session Manager tunnel (`aws/tunnel.sh`),
which dials *out* from the instance. The security group has zero inbound rules.
Publishing 443 behind nginx basic auth would put unreviewed allegations about
named companies on the open internet behind one shared password; the tunnel
removes that surface and authenticates with the same IAM identity as everything
else. The app's own basic auth stays as defence in depth.

**ARM64 everywhere.** `c7g.2xlarge` (backfill) and `t4g.small` (UI) are both
Graviton, so one image serves both, it builds natively on Apple Silicon, and it
is cheaper per vCPU-hour. `push-image.sh` passes `--platform linux/arm64`
explicitly — the default on an x86 machine would produce an image the instance
cannot run, and that failure surfaces only as "exec format error" inside
cloud-init logs.

**Budgets are a backstop, not a kill switch.** AWS Budgets refreshes ~3x/day, so
an action can fire 8–12 hours late. What actually bounds the bill is the
backfill powering the machine off when the queue empties (paired with
`InstanceInitiatedShutdownBehavior: terminate`), the idle alarm, the spot max
price, and having no NAT Gateway — a NAT alone is ~$32/month and is the usual
way a "free tier" account starts billing.

The two budgets invert `CostTypes.IncludeCredit` deliberately:
`true` tracks what you actually owe after credits (the card alarm), `false`
tracks gross usage (credit burn). Swapping them makes both meaningless.

### The UI fails closed

Binding anything but loopback makes `RESEARCH_UI_USER`/`RESEARCH_UI_PASSWORD`
mandatory and the password at least 16 characters; the server exits before the
port opens. Loopback with no credentials keeps the old `Host` check, so local
development is unchanged. `web/auth.ts` hashes before `timingSafeEqual` because
that function throws on differing lengths, and guarding it with a length check
reintroduces the leak it exists to close.

### Secrets

SSM Parameter Store `SecureString` (free; Secrets Manager is $0.40/secret/mo),
read at boot by an instance role scoped to `/employer-verification/*`. Never in
the image, never in user-data — user-data is readable through the metadata
service by every process on the box — and written to a mode-600 env file rather
than a `docker run` command line, which `ps` would expose.

`DATABASE_URL` is deliberately NOT copied from the local `.env`: it points at a
developer Postgres on `localhost:5433`, and an instance using it would boot,
fail every query, and read as an empty database rather than a misconfiguration.

### The virtual display

`docker-entrypoint.sh` starts Xvfb, openbox, x11vnc and noVNC **only** when
`RESEARCH_DISPLAY` is set, so a headless backfill pays nothing for it. Xvfb gets
`-nolisten tcp` but must NOT get `-nolisten unix`: that disables the only
transport Chrome and x11vnc have left, and the display comes up with nothing
able to attach. x11vnc binds loopback and has no password of its own — the
tunnel is the boundary.

Watch mode is capped at one company server-side, not just in the UI: headed
Chrome costs roughly double the time and memory, and sixteen visible lanes
would be neither watchable nor affordable.

### Container specifics

`--shm-size=1g` at run time, or Chrome renders fine and then kills tabs several
minutes in — which at 16 lanes reads as random mid-run crashes rather than a
configuration problem. `containerLaunchArgs()` detects a small `/dev/shm` and
falls back to `--disable-dev-shm-usage` with a warning. `--no-sandbox` is added
**only** in a container, never on the operator's machine, where the sandbox
works and the browser visits untrusted sites.

`computer use/package.json` duplicates the root's dependency versions rather
than inheriting them, because a Docker build context cannot reach a parent
directory. Keep the two in step. `tsx` is a runtime dependency, not a dev one:
the container executes the TypeScript sources directly.

## Contacts must be LOCAL, not head-office

`address` means **an address in the company's own country**. A multinational's
About page publishes its global headquarters, and that is a different fact about
a different place.

This slipped through every existing rule. The model read
"Weena 690, Rotterdam, Netherlands" off the site of a company hiring in Algeria,
quoted it correctly, and the grounding gate passed it — the quote *was* on the
page. The row then said `country = Algeria` with a Dutch address.

That is worse than an empty field. A missing address is visibly missing; a
foreign headquarters in an African address column is a confident, plausible,
WRONG value, and anyone filtering for companies with a presence in Algeria gets
one whose Algerian presence was never established.

`src/address-locality.ts` classifies deterministically **after** the model
answers, exactly as the grounding gate does:

- **local** — names the country being researched → stored as `address`
- **foreign** — names a different country → stored as `headquarters_address`,
  and `address` stays NULL
- **unspecified** — names no country → kept as `address`, but `address_locality`
  records that locality was never established

Three points that are easy to get wrong:

- The employer's own country is checked **first**, so "Nairobi, Kenya (a
  subsidiary of Acme Inc, USA)" is local, not foreign.
- A US state-plus-ZIP tail is treated as foreign even with no country named,
  because American addresses usually omit it and no African postal format
  collides with that shape.
- Country names match as **whole words**: otherwise "Chad" matches "Chadwick"
  and "Mali" matches "Malindi", relocating a company on a substring.

Postal components are parsed from the LOCAL address only. Parsing first would
pull a US ZIP into `postal_code` on a row whose country column says Kenya.

### The same rule applies to phone numbers

A Kenyan company listed on `+1 512` sends anyone who rings it to Texas.
`classifyPhone()` reads the ITU country code: the employer's own code first,
then every other, LONGEST CODE FIRST — otherwise `+254` is matched by some
shorter prefix. A foreign line is kept as `foreign_phone`; the `phone` column
never surfaces one.

A number in local format — `0712 345 678`, `(021) 555 0100` — is
**unspecified**, never guessed at. Inferring Kenya from the digits would be
fabrication, and calling it foreign would discard a real contact. Unspecified
therefore counts as local in the export view, because that is the ordinary shape
of a genuinely local number and excluding it would empty the column for most
companies.

**Email is deliberately never classified.** A domain carries no geography:
`info@acme.com` may be answered in Nairobi or in Texas and there is no evidence
either way, so inventing a verdict would be the very fabrication these checks
exist to prevent.

The calling codes are asserted in `tests/locality.test.ts` against a table
written out INDEPENDENTLY of the implementation. Checking the module against its
own constants would prove only that it equals itself, and a wrong code silently
relocates every number from that country.

Audited against stored data when this landed: 10 addresses (3 local, 7
unspecified, 0 foreign) and 17 phones (14 local, 3 unspecified, 0 foreign) —
nothing existing was lost or moved.
