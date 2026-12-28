import {
  STREAM_END_STATUSES,
  reasonCodeSchema,
  type CheckResult,
  type CheckState,
  type CheckStatus,
  type ReasonCode,
  type Verdict,
} from '@hiring/contract';
import { ApiError, type Client } from './client';

const ID = '00000000-0000-4000-8000-000000000000';
const STEP_MS = 1200;
const PROGRESS: CheckStatus[] = [
  'queued',
  'reading',
  'finding_company',
  'matching_job',
  'fetching_facts',
];

let scenario = '';
let answered: 'company' | 'skip' | null = null;
let askedForText = false;

function verdictFor(reason: ReasonCode): Verdict {
  if (reason === 'JOB_ON_COMPANY_SITE') return 'real';
  return reason === 'COMPANY_NOT_FOUND' ? 'fluke' : 'unsure';
}

function result(reason: ReasonCode): CheckResult {
  const found = reason === 'JOB_ON_COMPANY_SITE';
  const noCompany = reason === 'COMPANY_NOT_NAMED';
  const unknown = noCompany || reason.startsWith('COMPANY_');
  return {
    verdict: verdictFor(reason),
    reason,
    jobTitle: 'Operations Analyst',
    company: noCompany ? null : 'Harborline Logistics',
    jobUrl: found ? 'https://example.com/jobs/1' : null,
    facts: {
      jobOnCompanySite: found ? true : reason === 'JOB_NOT_ON_SITE' ? false : null,
      founded: unknown ? null : 2011,
      employees: unknown ? null : '201 to 500',
      headOffice: unknown ? null : 'Lagos',
      websiteSince: unknown ? null : 2012,
      openJobs: unknown ? null : 8,
    },
  };
}

function state(status: CheckStatus, extra: Partial<CheckState> = {}): CheckState {
  return {
    id: ID,
    status,
    queuePosition: status === 'queued' ? 3 : null,
    company: null,
    result: null,
    error: null,
    ...extra,
  };
}

function reasonFor(value: string): ReasonCode {
  const reason = reasonCodeSchema.safeParse(value);
  if (reason.success) return reason.data;
  if (value === 'unsure') return 'JOB_NOT_ON_SITE';
  if (value === 'fluke') return 'COMPANY_NOT_FOUND';
  return 'JOB_ON_COMPANY_SITE';
}

function script(): CheckState[] {
  const progress = PROGRESS.map((status) => state(status));
  if (answered === 'skip') {
    return [...progress, state('done', { result: result('COMPANY_NOT_NAMED') })];
  }
  const held = PROGRESS.find((status) => status === scenario);
  if (held) return [state(held)];
  if (!answered) {
    if (scenario === 'needs_company') return [state('needs_company')];
    if (scenario === 'needs_company_named') {
      return [state('needs_company', { company: 'Harborline Logistics' })];
    }
  }
  if (scenario === 'needs_text' && !askedForText) {
    askedForText = true;
    return [state('needs_text')];
  }
  if (scenario === 'failed') return [state('failed', { error: 'TIMEOUT' })];
  const done = state('done', { result: result(reasonFor(scenario)) });
  return scenario && !answered ? [done] : [...progress, done];
}

export const fakeClient: Client = {
  async create() {
    scenario = new URLSearchParams(window.location.search).get('fake') ?? '';
    answered = null;
    if (scenario === '429' || scenario === '503') throw new ApiError(Number(scenario));
    return ID;
  },

  async answer(_id, body) {
    answered = 'skip' in body ? 'skip' : 'company';
  },

  async cancel() {},

  follow(_id, onState) {
    const states = script();
    let timer: ReturnType<typeof setTimeout>;
    const next = (index: number) => {
      const current = states[index];
      if (!current) return;
      onState(current);
      if (!STREAM_END_STATUSES.includes(current.status)) {
        timer = setTimeout(next, STEP_MS, index + 1);
      }
    };
    timer = setTimeout(next, 300, 0);
    return () => clearTimeout(timer);
  },
};
