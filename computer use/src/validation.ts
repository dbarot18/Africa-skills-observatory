import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { AFRICAN_COUNTRIES } from '../../lib/constants';
import type { Duplicate, Job } from './types';

export function normalizedName(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}
export function publicUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      isIP(host.replace(/^\[|\]$/g, '')) || !host.includes('.') ||
      /(^|\.)(localhost|local|internal|test|invalid|example)$/.test(host) ||
      (url.port && !['80', '443'].includes(url.port))) throw new Error('Expected a public HTTP(S) URL without credentials or custom ports');
  // Job URLs may carry record identifiers, but never credentials.
  for (const key of url.searchParams.keys()) {
    if (/^(api[_-]?key|access[_-]?token|token|secret|password|authorization|signature)$/i.test(key)) {
      throw new Error('Credentials are not allowed in job URLs');
    }
  }
  url.hostname = host;
  return url;
}
export function canonicalUrl(raw: string): string {
  const url = publicUrl(raw);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || /^(fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  // Keep path case, trailing slash, scheme and identity query parameters: these can matter.
  return url.toString();
}
const nullableString = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
export function validateJob(raw: unknown, source: string, now = new Date()): { job?: Job; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['Record must be an object'] };
  const row = raw as Record<string, unknown>;
  const field = (key: string) => nullableString(row[key]);
  const title = field('title'), company = field('company'), country = field('country'), url = field('url');
  if (!title || title.length < 3 || title.length > 300) errors.push('Missing or invalid title');
  if (title && /^(home|jobs|all jobs|browse jobs|post a job|sign in|register|next|previous)$/i.test(title)) errors.push('Navigation link is not a posting');
  if (!company || /^(unknown|n\/?a|confidential|not specified|anonymous employer|confidential company)$/i.test(company)) errors.push('Employer identity missing');
  if (!country || !(AFRICAN_COUNTRIES as readonly string[]).includes(country)) errors.push('Unrecognized African country');
  let normalizedUrl = '';
  try { normalizedUrl = canonicalUrl(url ?? ''); } catch { errors.push('Invalid or unsafe posting URL'); }
  const website = field('employerWebsite');
  if (website) try { publicUrl(website); } catch { errors.push('Invalid employer website'); }
  const date = field('postedAt');
  const estimated = row.postedAtEstimated === true;
  if (date && (!Number.isFinite(Date.parse(date)) || Date.parse(date) > now.getTime() + 86_400_000)) errors.push('Invalid or future posting date');
  for (const key of ['salaryMinUsd', 'salaryMaxUsd']) {
    const value = row[key];
    if (value != null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) errors.push(`Invalid ${key}`);
  }
  const min = row.salaryMinUsd, max = row.salaryMaxUsd;
  if (typeof min === 'number' && typeof max === 'number' && min > max) errors.push('Salary minimum exceeds maximum');
  if (errors.length) return { errors };
  return { errors, job: {
    externalId: field('externalId') ?? createHash('sha256').update(`${source}\0${normalizedUrl}`).digest('hex').slice(0, 24),
    source, title: title!, company: company!, country: country!, city: field('city'), url: normalizedUrl,
    employerWebsite: website, postedAt: date && !estimated ? new Date(date).toISOString() : null,
    postedAtEstimated: estimated, salaryMinUsd: min as number ?? null, salaryMaxUsd: max as number ?? null,
    description: field('description')?.slice(0, 30_000) ?? null,
  } };
}
export function identity(job: Job): string {
  return createHash('sha256').update(JSON.stringify([job.source, job.externalId, job.url, job.company, job.country])).digest('hex').slice(0, 24);
}
/** Names alone generate review candidates; they never delete or merge different vacancies. */
export function deduplicate(jobs: Job[], previous: Job[] = []): { unique: Job[]; duplicates: Duplicate[] } {
  const bySource = new Map<string, Job>(), byUrl = new Map<string, Job>(), byRole = new Map<string, Job>();
  const unique: Job[] = [], duplicates: Duplicate[] = [];
  const sourceKey = (job: Job) => JSON.stringify([job.source, job.externalId]);
  const roleKey = (job: Job) => JSON.stringify([normalizedName(job.company), normalizedName(job.title), job.country, job.city]);
  const remember = (job: Job) => {
    if (!bySource.has(sourceKey(job))) bySource.set(sourceKey(job), job);
    if (!byUrl.has(job.url)) byUrl.set(job.url, job);
    if (!byRole.has(roleKey(job))) byRole.set(roleKey(job), job);
  };
  previous.forEach(remember);
  for (const job of jobs) {
    const exact = bySource.get(sourceKey(job)) ?? byUrl.get(job.url);
    if (exact) {
      const repost = exact.postedAt && job.postedAt && Math.abs(Date.parse(exact.postedAt) - Date.parse(job.postedAt)) > 30 * 86_400_000;
      const same = roleKey(exact) === roleKey(job) && !repost;
      duplicates.push({ record: job, matchedIdentity: identity(exact), reason: same ? 'Same source ID or canonical posting URL' : 'Source identity reused with conflicting role/location or a later repost', action: same ? 'same_record' : 'review_candidate' });
      if (same) continue;
    } else {
      const candidate = byRole.get(roleKey(job));
      if (candidate) duplicates.push({ record: job, matchedIdentity: identity(candidate), reason: 'Same employer/title/location; could be a distinct vacancy or repost', action: 'review_candidate' });
    }
    remember(job); unique.push(job);
  }
  return { unique, duplicates };
}
