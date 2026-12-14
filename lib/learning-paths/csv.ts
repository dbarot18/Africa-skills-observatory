/**
 * CSV for other departments (faculty only): a version's paths, one row per course placement, and the
 * change log, one row per change. UTF-8 with a byte-order mark, so Excel opens it as Unicode.
 * Text cells that start like a formula (= + - @) are prefixed with an apostrophe: course names and
 * notes are data, and a spreadsheet must not run them.
 */
import { MODEL, TIERS, TIER_NAME, coverage, resolve, type Content } from "./content";

const FORMULA = /^[=+\-@\t\r]/;
function cell(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (FORMULA.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

const ROLE: Record<string, string> = {
  orientation: "Start here", career: "Career-specific", foundation: "Foundation", employability: "Employability", readiness: "Optional career readiness",
  certificate: "Certification", course: "Tier 3 course", trending: "Trending", elective: "Elective",
};

export function pathsCsv(v: { number: number; createdAt: Date | string }, content: Content, approvedAt: string | null, livePostings: Record<string, number>): string {
  const eff = resolve(content);
  const area = Object.fromEntries(MODEL.areas.map((a) => [a.key, a.name]));
  const rows: unknown[][] = [[
    "version", "approved_for_students", "area", "path_key", "path", "path_status", "tier", "position", "course", "role", "course_kind", "level",
    "relevance", "relevance_evidence", "onet_core_task_fit", "live_postings", "path_skill_coverage", "course_record",
  ]];
  for (const p of eff.paths) {
    const cov = p.status === "active" ? coverage(p, p.picks, eff.catalog) : null;
    for (const t of TIERS) {
      (p.picks[t] ?? []).forEach(([name, role], i) => {
        const c = eff.catalog[name], s = p.scores[name];
        const firstCert = t === "3" && role === "certificate" && (p.picks["3"] ?? []).findIndex((x) => x[1] === "certificate") === i;
        rows.push([
          v.number, approvedAt ?? "", area[p.area] ?? p.area, p.key, p.name, p.status, TIER_NAME[t], i + 1, name,
          role === "certificate" ? (firstCert ? "Primary certification" : "Alternative certification") : ROLE[role] ?? role,
          c ? (c.kind === "t3course" ? "Tier 3 course" : c.kind) : "unknown", c?.level ?? "",
          s ? s[0] : "", s ? s[1] : "", s && s[3] != null ? s[3] : "", livePostings[p.key] ?? "",
          cov ? (cov.pending ? "pending" : Math.round(cov.value * 1000) / 10 + "%") : "",
          !c ? "missing" : c.revises ? "catalogue course, structure uploaded by faculty" : c.uploaded ? "uploaded by faculty" : "TEC course folders",
        ]);
      });
    }
  }
  return toCsv(rows);
}

type Entry = { number: number; createdAt: string | Date; author: string; source: string; message: string; changes: string[]; approvals: { approvedBy: string; note: string; publishedAt: string }[] };

export function changesCsv(versions: Entry[]): string {
  const rows: unknown[][] = [["version", "committed_at", "author", "source", "message", "change", "approved_for_students_at", "approved_by", "approval_note"]];
  for (const v of [...versions].sort((a, b) => a.number - b.number)) {
    const at = new Date(v.createdAt).toISOString();
    const appr = v.approvals.length ? v.approvals[v.approvals.length - 1] : null;
    const lines = v.changes.length ? v.changes : [v.number === 1 ? "Generated learning paths (version 1)" : "(no change in the paths)"];
    for (const line of lines) rows.push([v.number, at, v.author, v.source, v.message, line, appr?.publishedAt ?? "", appr?.approvedBy ?? "", appr?.note ?? ""]);
  }
  return toCsv(rows);
}
