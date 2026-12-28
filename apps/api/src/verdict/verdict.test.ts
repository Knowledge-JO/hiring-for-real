import { describe, expect, it } from 'vitest';
import { pickVerdict, type Evidence } from './verdict.js';

const base: Evidence = {
  skipped: false,
  hasWebsite: true,
  lookups: [],
  domainAgeDays: null,
  jobOnLinkedBoard: false,
  jobOnUnlinkedBoard: false,
  jobListRead: false,
};
const noSite = { hasWebsite: false };

describe('verdict rules', () => {
  it.each<[string, Partial<Evidence>, string, string]>([
    ['1 skipped', { skipped: true, jobOnLinkedBoard: true }, 'unsure', 'COMPANY_NOT_NAMED'],
    ['2 a failed lookup', { ...noSite, lookups: ['not_found', 'not_found', 'failed'] }, 'unsure', 'COMPANY_LOOKUP_INCOMPLETE'],
    ['3 two empty lookups', { ...noSite, lookups: ['not_found', 'not_found'] }, 'fluke', 'COMPANY_NOT_FOUND'],
    ['4 one lookup', { ...noSite, lookups: ['not_found'] }, 'unsure', 'COMPANY_LOOKUP_INCOMPLETE'],
    ['4 no lookups', noSite, 'unsure', 'COMPANY_LOOKUP_INCOMPLETE'],
    ['4 found without a website', { ...noSite, lookups: ['not_found', 'found'] }, 'unsure', 'COMPANY_LOOKUP_INCOMPLETE'],
    ['5 new website', { domainAgeDays: 89, jobOnLinkedBoard: true }, 'unsure', 'NEW_WEBSITE'],
    ['6 job on the site', { domainAgeDays: 90, jobOnLinkedBoard: true }, 'real', 'JOB_ON_COMPANY_SITE'],
    ['7 unlinked board', { jobOnUnlinkedBoard: true, jobListRead: true }, 'unsure', 'BOARD_NOT_LINKED'],
    ['8 unreadable list', {}, 'unsure', 'COULD_NOT_READ_JOBS'],
    ['9 job not listed', { jobListRead: true }, 'unsure', 'JOB_NOT_ON_SITE'],
  ])('rule %s', (_name, evidence, verdict, reason) => {
    expect(pickVerdict({ ...base, ...evidence })).toEqual({ verdict, reason });
  });
});
