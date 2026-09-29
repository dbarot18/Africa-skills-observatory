import { createHash } from 'node:crypto';
import { normalizedName, validateJob } from './validation';
import type { Job } from './types';

export type Employer = {
  id: string;
  company: string;
  country: string;
  jobs: number;
  sources: string[];
  representative: Job;
  identityNote?: string;
};

/** Stable identity for a hiring company: normalized name within one country. */
export const employerId = (job: Pick<Job, 'company' | 'country'>): string =>
  createHash('sha256').update(JSON.stringify([normalizedName(job.company), job.country])).digest('hex').slice(0, 24);

export const baseSource = (source: string): string => /^AI Parser \((.+)\)$/.exec(source)?.[1] ?? source;

/**
 * Group postings into company identities.
 *
 * Every identified company is researchable. The old routing gate — research only
 * after a recorded API failure *and* a later parser failure — is gone with the
 * parser tier: source history described the aggregator's availability, never
 * anything about the company.
 */
export function employerInventory(rows: Record<string, unknown>[]): {
  rows: number; missingEmployer: number; invalidRows: number; employers: Employer[];
} {
  const employers = new Map<string, Employer>();
  let missingEmployer = 0, invalidRows = 0;

  for (const row of rows) {
    const parsed = validateJob(row, String(row.source));
    if (!parsed.job) {
      if (parsed.errors.includes('Employer identity missing')) missingEmployer++;
      invalidRows++;
      continue;
    }
    const job = parsed.job, id = employerId(job), source = baseSource(job.source);
    const existing = employers.get(id);
    if (existing) {
      existing.jobs++;
      if (!existing.sources.includes(source)) existing.sources.push(source);
    } else {
      employers.set(id, { id, company: job.company, country: job.country, jobs: 1, sources: [source], representative: job });
    }
  }

  // An aggregator's own name in the company column identifies the job board, not
  // the hiring employer. Researching it would profile the wrong entity.
  for (const employer of employers.values()) {
    const normalized = normalizedName(employer.company);
    if (['brightermonday', 'jobberman', 'fuzu', 'myjobmag'].some(name => normalized.startsWith(name))) {
      employer.identityNote = 'The company field names the aggregator or recruiting service, not the hiring company. Identify the actual employer before researching.';
    }
  }

  return {
    rows: rows.length, missingEmployer, invalidRows,
    employers: [...employers.values()].sort((a, b) => a.country.localeCompare(b.country) || a.company.localeCompare(b.company)),
  };
}
