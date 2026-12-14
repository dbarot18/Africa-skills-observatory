/**
 * Live signals for faculty: what the dashboard's job data, the employer-verification pipeline
 * and O*NET say about each path now, next to what faculty approved. Every figure here is
 * computed from rows; nothing is estimated. Shares are of the dashboard's own postings.
 *
 * Read with the demand side's known limits (CLAUDE.md): skills come from job titles and
 * technologies only (there is no description column), "Communication" is the communications
 * profession rather than the soft skill, and "Data Analysis" also absorbs "data entry".
 */
import { prisma } from "../prisma";
import { makeMatcher, type Rules } from "../learning-paths-match";
import onetJson from "./onet.json";
import vocabJson from "./vocab.json";
import { MODEL, coverage, resolve, rulesFor, validate, type Content, type EffectivePath } from "./content";
import { employerId, employerRecords, isAggregator, TAG, type EmployerRecord, type Tag } from "./employers";
import { lastPublication } from "./versions";

type OnetOcc = { title: string; jz: number | null; tasks: [number, string][]; hot: string[]; hot_total?: number; hot_in_demand?: number; demand: string[]; core_tasks: number };
export const ONET = onetJson as unknown as {
  source: string;
  paths: Record<string, { code: string; title: string; weight: number }[]>;
  occupations: Record<string, OnetOcc>;
};
const VOCAB = vocabJson as unknown as { synonyms: Record<string, string>; not_skills: string[] };
const NOT_SKILLS = new Set(VOCAB.not_skills);

/** onet/scripts/skill_tree.norm: the snapshot's skill keys, so live skills compare with what courses teach. */
export function normSkill(s: string): string {
  let x = s.trim().toLowerCase().replace(/_/g, "-");
  x = VOCAB.synonyms[x] ?? x;
  return x.replace(/[\s-]+/g, " ").trim();
}
const SKILL_NOTE: Record<string, string> = {
  communication: "postings for the communications profession (titles such as Communication Officer), not the soft skill",
  "data analysis": "also counts “data entry”, which is clerical work",
};

type LiveJob = { id: number; code: string | null; title: string; company: string; country: string; month: string | null; employer: string | null };
type LiveData = {
  at: number;
  jobs: LiveJob[];
  totalJobs: number;
  newest: string | null;
  monthTotals: Map<string, number>;
  skills: Map<number, string[]>;
  skillName: Map<string, string>;
  employers: { available: boolean; byId: Map<string, EmployerRecord> };
};

let cache: LiveData | null = null;
let loading: Promise<LiveData> | null = null;
const TTL_MS = 60_000;

async function load(): Promise<LiveData> {
  const [jobs, skills, employers] = await Promise.all([
    prisma.$queryRaw<{ id: number; code: string | null; title: string; company: string; country: string; posted: Date; est: boolean }[]>`
      SELECT j.id, o."onetCode" AS code, j.title, j.company, j.country, j."postedAt" AS posted, j."postedAtEstimated" AS est
      FROM "Job" j LEFT JOIN "JobOccupation" o ON o."jobId" = j.id`,
    prisma.$queryRaw<{ jobId: number; name: string }[]>`
      SELECT js."jobId", s.name FROM "JobSkill" js JOIN "Skill" s ON s.id = js."skillId"`,
    employerRecords(),
  ]);
  const monthTotals = new Map<string, number>();
  let newest: Date | null = null;
  const out: LiveJob[] = jobs.map((j) => {
    // an estimated date is the ingest time, not a publication date: it takes no part in the trend
    const month = j.est ? null : new Date(j.posted).toISOString().slice(0, 7);
    if (month) monthTotals.set(month, (monthTotals.get(month) ?? 0) + 1);
    if (!j.est && (!newest || j.posted > newest)) newest = j.posted;
    return { id: j.id, code: j.code, title: j.title, company: j.company, country: j.country, month, employer: employerId(j.company, j.country) };
  });
  const byJob = new Map<number, string[]>(), skillName = new Map<string, string>();
  for (const r of skills) {
    const k = normSkill(r.name);
    if (!k || NOT_SKILLS.has(k)) continue;
    if (!skillName.has(k)) skillName.set(k, r.name);
    const l = byJob.get(r.jobId);
    if (l) l.push(k); else byJob.set(r.jobId, [k]);
  }
  const n = newest as Date | null;
  return { at: Date.now(), jobs: out, totalJobs: jobs.length, newest: n ? n.toISOString() : null, monthTotals, skills: byJob, skillName, employers };
}

export async function liveData(): Promise<LiveData> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  if (!loading) loading = load().then((d) => { cache = d; return d; }).finally(() => { loading = null; });
  return loading;
}

export type Alert = { level: "warn" | "info"; code: string; message: string };

export type PathSignals = {
  key: string;
  name: string;
  status: string;
  postings: { now: number; atApproval: number | null; snapshot: number; shareNow: number; shareAtApproval: number | null; approvedAt: string | null; approvalBasis: string | null };
  trend: { month: string; postings: number; total: number; share: number }[];
  occupations: { code: string; title: string; postings: number; jz: number | null }[];
  skills: { key: string; name: string; postings: number; share: number; taught: boolean; inSnapshot: boolean; note?: string }[];
  employers: {
    available: boolean;
    distinct: number;
    postingsByTag: Record<string, number>;
    verifiedShare: number;
    top: { id: string | null; name: string; country: string; postings: number; tag: Tag | "none"; label: string; aggregator: boolean }[];
  };
  /** hot: O*NET Hot Technology tools, those also In Demand first; hotTotal: how many the occupation has; hotInDemand: how many of those are In Demand */
  onet: { code: string; title: string; weight: number; jz: number | null; tasks: [number, string][]; hot: string[]; hotTotal: number; hotInDemand: number }[];
  coverage: { value: number; pending: boolean };
  alerts: Alert[];
};

type Approval = { at: string; basis: string; counts: { totalJobs?: number; paths?: Record<string, number> } } | null;

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

function trendOf(d: LiveData, members: LiveJob[]) {
  const months = [...d.monthTotals.entries()].filter(([, n]) => n >= 100).map(([m]) => m).sort().slice(-6);
  const per = new Map<string, number>();
  for (const j of members) if (j.month) per.set(j.month, (per.get(j.month) ?? 0) + 1);
  return months.map((m) => ({ month: m, postings: per.get(m) ?? 0, total: d.monthTotals.get(m) ?? 0, share: (per.get(m) ?? 0) / (d.monthTotals.get(m) || 1) }));
}

/** Signals for one path of a version. `rules` are the version's matching rules (rulesFor). */
export function signalsFor(d: LiveData, p: EffectivePath, rules: Rules, eff: ReturnType<typeof resolve>, content: Content, approval: Approval): PathSignals {
  const matcher = makeMatcher(rules);
  const rule = matcher.paths.find((r) => r.key === p.key);
  const members = rule ? d.jobs.filter((j) => matcher.inPath(rule, j.code, j.title)) : [];
  const now = members.length;
  const atApproval = approval?.counts.paths?.[p.key] ?? null;
  const shareNow = d.totalJobs ? now / d.totalJobs : 0;
  const shareAtApproval = atApproval != null && approval?.counts.totalJobs ? atApproval / approval.counts.totalJobs : null;

  const occ = new Map<string, number>();
  for (const j of members) if (j.code) occ.set(j.code, (occ.get(j.code) ?? 0) + 1);
  const occupations = [...occ.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6)
    .map(([code, n]) => ({ code, title: ONET.occupations[code]?.title ?? code, postings: n, jz: ONET.occupations[code]?.jz ?? null }));

  const cov = coverage(p, p.picks, eff.catalog);
  const snapshotSkills = new Set(p.cov.map(([s]) => s));
  const sk = new Map<string, number>();
  for (const j of members) for (const k of new Set(d.skills.get(j.id) ?? [])) sk.set(k, (sk.get(k) ?? 0) + 1);
  const skills = [...sk.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15).map(([k, n]) => ({
    key: k, name: d.skillName.get(k) ?? k, postings: n, share: now ? n / now : 0, taught: cov.taught.has(k), inSnapshot: snapshotSkills.has(k),
    ...(SKILL_NOTE[k] ? { note: SKILL_NOTE[k] } : {}),
  }));

  const byEmp = new Map<string, { id: string | null; name: string; country: string; n: number }>();
  const postingsByTag: Record<string, number> = {};
  for (const j of members) {
    const rec = j.employer ? d.employers.byId.get(j.employer) : undefined;
    const tag = j.employer ? (rec?.tag ?? "not_researched") : "none";
    postingsByTag[tag] = (postingsByTag[tag] ?? 0) + 1;
    const key = j.employer ?? `none:${j.company}`;
    const e = byEmp.get(key);
    if (e) e.n++; else byEmp.set(key, { id: j.employer, name: rec?.name ?? j.company, country: j.country, n: 1 });
  }
  const verified = (postingsByTag.registry_verified ?? 0) + (postingsByTag.verified_evidence ?? 0);
  const top = [...byEmp.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 10).map((e) => {
    const rec = e.id ? d.employers.byId.get(e.id) : undefined;
    const tag: Tag | "none" = e.id ? (rec?.tag ?? "not_researched") : "none";
    return { id: e.id, name: e.name, country: e.country, postings: e.n, tag, label: tag === "none" ? "No employer named" : TAG[tag].label, aggregator: isAggregator(e.name) };
  });

  const occs = p.added ? (content.paths.find((x) => x.key === p.key)?.taskOccupations ?? []) : (ONET.paths[p.key] ?? []);
  const onet = occs.slice(0, 4).map((o) => {
    const x = ONET.occupations[o.code];
    return { code: o.code, title: x?.title ?? o.title, weight: o.weight, jz: x?.jz ?? null, tasks: (x?.tasks ?? []).slice(0, 3), hot: x?.hot ?? [], hotTotal: x?.hot_total ?? x?.hot.length ?? 0, hotInDemand: x?.hot_in_demand ?? 0 };
  });

  const alerts: Alert[] = [];
  if (p.status === "retired") alerts.push({ level: "info", code: "retired", message: "Retired in this version: students do not see it, and its postings count toward the paths that would otherwise take them." });
  if (shareAtApproval != null && atApproval != null && atApproval >= 30 && shareAtApproval > 0) {
    const change = shareNow / shareAtApproval - 1;
    if (Math.abs(change) >= 0.2)
      alerts.push({ level: "warn", code: "demand-shift", message: `Share of all postings moved from ${pct(shareAtApproval)} (${approval?.basis}) to ${pct(shareNow)} now (${change > 0 ? "+" : ""}${Math.round(change * 100)}%).` });
  }
  if (rule && now < 30) alerts.push({ level: "info", code: "small-sample", message: `${now} live postings: read the shares below with care.` });
  const untaught = skills.filter((s) => s.share >= 0.1 && !s.taught && !s.note);
  if (untaught.length && !cov.pending)
    alerts.push({ level: "warn", code: "untaught-skill", message: `Requested in at least 10% of this path's live postings and taught by no core course: ${untaught.slice(0, 4).map((s) => `${s.name} (${pct(s.share)})`).join(", ")}.` });
  const check = validate(content);
  for (const w of check.warnings) if (w.path === p.key && ["low-relevance", "weak-certificate", "no-certificate"].includes(w.code)) alerts.push({ level: "warn", code: w.code, message: w.message.replace(`${p.name}: `, "").replace(`${p.name}, `, "") });

  return {
    key: p.key, name: p.name, status: p.status,
    postings: { now, atApproval, snapshot: p.postings, shareNow, shareAtApproval, approvedAt: approval?.at ?? null, approvalBasis: approval?.basis ?? null },
    trend: trendOf(d, members), occupations, skills,
    employers: { available: d.employers.available, distinct: byEmp.size, postingsByTag, verifiedShare: now ? verified / now : 0, top },
    onet, coverage: { value: cov.value, pending: cov.pending }, alerts,
  };
}

async function approval(): Promise<Approval> {
  const pub = await lastPublication();
  if (!pub) return null;
  const counts = (pub.liveCounts ?? {}) as { basis?: string; label?: string; totalJobs?: number; paths?: Record<string, number> };
  return { at: pub.publishedAt.toISOString(), basis: counts.basis === "snapshot" ? counts.label ?? "analysis snapshot" : "live counts at approval", counts };
}

/** Signals for one path, or every path's headline figures, for a version's content. */
export async function pathSignals(content: Content, key: string) {
  const [d, appr] = await Promise.all([liveData(), approval()]);
  const eff = resolve(content);
  const p = eff.byKey[key];
  if (!p) return null;
  // a retired path is read under the rules it had while active, so faculty see what it covered
  const rules = p.status === "retired" ? rulesFor({ ...content, paths: content.paths.map((x) => (x.key === key ? { ...x, status: "active" as const } : x)) }) : rulesFor(content);
  return { ...meta(d), path: signalsFor(d, p, rules, eff, content, appr) };
}

export async function allSignals(content: Content) {
  const [d, appr] = await Promise.all([liveData(), approval()]);
  const eff = resolve(content);
  const rules = rulesFor(content);
  const paths = eff.paths.filter((p) => p.status === "active").map((p) => {
    const s = signalsFor(d, p, rules, eff, content, appr);
    return { key: s.key, name: s.name, area: p.area, postings: s.postings, verifiedShare: s.employers.verifiedShare, coverage: s.coverage, alerts: s.alerts };
  });
  return { ...meta(d), paths };
}

function meta(d: LiveData) {
  const newest = d.newest ? new Date(d.newest) : null;
  const days = newest ? Math.floor((Date.now() - newest.getTime()) / 86_400_000) : null;
  return {
    computedAt: new Date(d.at).toISOString(),
    totalJobs: d.totalJobs,
    newestPosting: d.newest,
    stale: days != null && days > 30 ? `The newest posting is from ${newest!.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} (${days} days ago): demand figures are as of then. A dashboard sync refreshes them.` : null,
    employersAvailable: d.employers.available,
    sources: {
      postings: "Dashboard job postings, classified to O*NET 31.0 occupations (JobOccupation)",
      skills: "ESCO skills extracted from posting titles and technologies (JobSkill); there is no description column",
      employers: d.employers.available ? "Employer-verification pipeline (research schema in this database)" : "Employer verification is not in this database",
      onet: MODEL.onetSource,
    },
  };
}
