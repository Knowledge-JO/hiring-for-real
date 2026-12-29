import type { CheckState, ReasonCode, Verdict } from '@hiring/contract';

export function progressText(state: CheckState | null): string {
  switch (state?.status) {
    case 'queued':
      return state.queuePosition === null ? '' : `You're number ${state.queuePosition} in line`;
    case 'reading':
      return 'Reading the job post';
    case 'finding_company':
      return 'Finding the company';
    case 'matching_job':
      return "Looking for this job on the company's website";
    case 'fetching_facts':
      return 'Getting company details';
    default:
      return '';
  }
}

export const HEADINGS: Record<Verdict, string> = {
  real: 'Looks real',
  unsure: "Can't confirm it",
  fluke: 'Likely a fluke',
};

export const SENTENCES: Record<ReasonCode, string> = {
  JOB_ON_COMPANY_SITE: 'The company exists and this job is on its own website.',
  JOB_NOT_ON_SITE: "The company exists, but this job isn't on its website.",
  COULD_NOT_READ_JOBS: "The company has a website, but we couldn't read its job list.",
  BOARD_NOT_LINKED:
    "The job is on a hiring page that we couldn't link to the company's website.",
  NEW_WEBSITE: "The company's website is less than 90 days old.",
  COMPANY_NOT_NAMED: "The post doesn't say which company is hiring.",
  COMPANY_LOOKUP_INCOMPLETE: "We couldn't find enough about this company.",
  COMPANY_NOT_FOUND: "We couldn't find a company behind this post.",
};

export function problemMessage(status?: number): string {
  if (status === 429) return "You've reached 5 checks this hour. Try again later.";
  if (status === 503) {
    return 'Too many people are checking right now. Try again in a few minutes.';
  }
  return "The check didn't finish. Try again.";
}
