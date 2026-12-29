import { z } from 'zod';

export const checkStatusSchema = z.enum([
  'queued',
  'reading',
  'finding_company',
  'matching_job',
  'fetching_facts',
  'needs_company',
  'needs_text',
  'done',
  'failed',
]);
export type CheckStatus = z.infer<typeof checkStatusSchema>;

export const verdictSchema = z.enum(['real', 'unsure', 'fluke']);
export type Verdict = z.infer<typeof verdictSchema>;

export const reasonCodeSchema = z.enum([
  'JOB_ON_COMPANY_SITE',
  'JOB_NOT_ON_SITE',
  'COULD_NOT_READ_JOBS',
  'BOARD_NOT_LINKED',
  'NEW_WEBSITE',
  'COMPANY_NOT_NAMED',
  'COMPANY_LOOKUP_INCOMPLETE',
  'COMPANY_NOT_FOUND',
]);
export type ReasonCode = z.infer<typeof reasonCodeSchema>;

// null always means "we don't know".
export const checkResultSchema = z.object({
  verdict: verdictSchema,
  reason: reasonCodeSchema,
  jobTitle: z.string().nullable(),
  company: z.string().nullable(),
  jobUrl: z.string().nullable(),
  facts: z.object({
    jobOnCompanySite: z.boolean().nullable(),
    founded: z.number().int().nullable(),
    employees: z.string().nullable(),
    headOffice: z.string().nullable(),
    websiteSince: z.number().int().nullable(),
    openJobs: z.number().int().nullable(),
  }),
});
export type CheckResult = z.infer<typeof checkResultSchema>;

export const checkStateSchema = z.object({
  id: z.uuid(),
  status: checkStatusSchema,
  queuePosition: z.number().int().nullable(),
  // Set with needs_company when the post named a company but no website was found.
  company: z.string().nullable(),
  result: checkResultSchema.nullable(),
  error: z.enum(['TIMEOUT', 'INTERNAL']).nullable(),
});
export type CheckState = z.infer<typeof checkStateSchema>;

export const createCheckSchema = z.object({
  input: z.string().trim().min(10).max(20_000),
});
export type CreateCheck = z.infer<typeof createCheckSchema>;

export const createCheckResponseSchema = z.object({ id: z.uuid() });
export type CreateCheckResponse = z.infer<typeof createCheckResponseSchema>;

export const answerCompanySchema = z.union([
  z.strictObject({ company: z.string().trim().min(1).max(200) }),
  z.strictObject({ skip: z.literal(true) }),
]);
export type AnswerCompany = z.infer<typeof answerCompanySchema>;

export const STREAM_END_STATUSES: readonly CheckStatus[] = [
  'done',
  'failed',
  'needs_company',
  'needs_text',
];
