import type { ReasonCode, Verdict } from '@hiring/contract';

export type Lookup = 'found' | 'not_found' | 'failed';

export interface Evidence {
  skipped: boolean;
  hasWebsite: boolean;
  lookups: Lookup[];
  domainAgeDays: number | null;
  jobOnLinkedBoard: boolean;
  jobOnUnlinkedBoard: boolean;
  jobListRead: boolean;
}

export interface Ruling {
  verdict: Verdict;
  reason: ReasonCode;
}

const rule = (verdict: Verdict, reason: ReasonCode): Ruling => ({ verdict, reason });

/** SPEC section 6, in order. Plain code, no model. */
export function pickVerdict(e: Evidence): Ruling {
  if (e.skipped) return rule('unsure', 'COMPANY_NOT_NAMED');
  if (!e.hasWebsite) {
    if (e.lookups.includes('failed')) return rule('unsure', 'COMPANY_LOOKUP_INCOMPLETE');
    if (e.lookups.length >= 2 && e.lookups.every((l) => l === 'not_found')) {
      return rule('fluke', 'COMPANY_NOT_FOUND');
    }
    return rule('unsure', 'COMPANY_LOOKUP_INCOMPLETE');
  }
  if (e.domainAgeDays !== null && e.domainAgeDays < 90) return rule('unsure', 'NEW_WEBSITE');
  if (e.jobOnLinkedBoard) return rule('real', 'JOB_ON_COMPANY_SITE');
  if (e.jobOnUnlinkedBoard) return rule('unsure', 'BOARD_NOT_LINKED');
  if (!e.jobListRead) return rule('unsure', 'COULD_NOT_READ_JOBS');
  return rule('unsure', 'JOB_NOT_ON_SITE');
}
