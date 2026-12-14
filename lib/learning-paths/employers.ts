/**
 * Employers behind a path's postings, linked to the employer-verification pipeline
 * (`computer use/`, its research schema in the same database).
 *
 * The pipeline identifies an employer by normalized name + country. This is a port of
 * `normalizedName` (computer use/src/validation.ts) and `employerId`
 * (computer use/src/employers.ts); that folder is not part of the dashboard build, so it is
 * ported rather than imported. scripts/check-learning-paths-faculty.ts checks the port
 * reproduces every research.company id from the Job table.
 *
 * Read the tags as the pipeline defines them: "risk_flagged" means a quoted concern that needs
 * human review, not a finding of fraud; "blocked" means the pipeline could not look, not that
 * the company is absent; and "not_researched" says nothing about the employer at all.
 */
import { createHash } from "node:crypto";
import { prisma } from "../prisma";

export function normalizedName(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

const PLACEHOLDER = /^(unknown|n\/?a|confidential|not specified|anonymous employer|confidential company)$/i;
const AGGREGATORS = ["brightermonday", "jobberman", "fuzu", "myjobmag"];

/** The pipeline's employer id, or null where the posting names no employer (it registers none for those). */
export function employerId(company: string | null | undefined, country: string | null | undefined): string | null {
  const c = (company ?? "").trim(), k = (country ?? "").trim();
  if (!c || PLACEHOLDER.test(c) || !k) return null;
  return createHash("sha256").update(JSON.stringify([normalizedName(c), k])).digest("hex").slice(0, 24);
}

/** The company field names a job board or recruiter, not the hiring employer. */
export const isAggregator = (company: string) => AGGREGATORS.some((a) => normalizedName(company).startsWith(a));

export type Tag = "registry_verified" | "verified_evidence" | "partial_evidence" | "risk_flagged" | "unresolved" | "blocked" | "not_researched";

export const TAG: Record<Tag, { label: string; note: string; verified: boolean }> = {
  registry_verified: { label: "Registry verified", note: "a government register record quotes the company", verified: true },
  verified_evidence: { label: "Verified", note: "quoted facts from the company's own site, directories or LinkedIn page", verified: true },
  partial_evidence: { label: "Partial evidence", note: "some quoted facts; identity not fully established", verified: false },
  risk_flagged: { label: "Risk signals, needs review", note: "a quoted concern for a person to review; not a finding of fraud", verified: false },
  unresolved: { label: "Unresolved", note: "researched; readable pages established no identity", verified: false },
  blocked: { label: "Could not look", note: "every page refused the browser; unknown, not absent", verified: false },
  not_researched: { label: "Not yet researched", note: "the pipeline has not reached this employer", verified: false },
};

export type EmployerRecord = { id: string; name: string; country: string; tag: Tag; evidenceCount: number; governmentVerified: boolean; researchedAt: string | null };

/** Every employer the pipeline knows, by id; empty with available=false when the research schema is not in this database. */
export async function employerRecords(): Promise<{ available: boolean; byId: Map<string, EmployerRecord> }> {
  const exists = await prisma.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('research.crm_record')::text AS t`;
  if (!exists[0]?.t) return { available: false, byId: new Map() };
  const rows = await prisma.$queryRaw<{ id: string; name: string; country: string; tag: string; ev: bigint | null; gov: boolean | null; at: Date | null }[]>`
    SELECT company_id AS id, company_name AS name, country, verification_tag AS tag, evidence_count AS ev,
           government_verified AS gov, researched_at AS at
    FROM research.crm_record`;
  const byId = new Map<string, EmployerRecord>();
  for (const r of rows) {
    const tag = (r.tag in TAG ? r.tag : "not_researched") as Tag;
    byId.set(r.id, { id: r.id, name: r.name, country: r.country, tag, evidenceCount: Number(r.ev ?? 0), governmentVerified: Boolean(r.gov), researchedAt: r.at ? new Date(r.at).toISOString() : null });
  }
  return { available: true, byId };
}
