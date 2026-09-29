export type Job = {
  externalId: string;
  source: string;
  title: string;
  company: string;
  country: string;
  city: string | null;
  url: string;
  employerWebsite: string | null;
  postedAt: string | null;
  postedAtEstimated: boolean;
  salaryMinUsd: number | null;
  salaryMaxUsd: number | null;
  description: string | null;
};

export type Observation = {
  id: string;
  url: string;
  websiteName?: string;
  retrievedAt: string;
  text: string;
  sha256: string;
  /** Present only when a screenshot exists; grounding requires one. */
  screenshot?: string;
};

export type FindingKind = 'fee_request' | 'credential_request' | 'impersonation_warning';
export type Finding = { kind: FindingKind; observationId: string; quote: string };

export type Duplicate = { record: Job; matchedIdentity: string; reason: string; action: 'same_record' | 'review_candidate' };
