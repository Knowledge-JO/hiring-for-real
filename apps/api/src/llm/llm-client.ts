import type { z } from 'zod';

export interface JsonRequest<T> {
  system: string;
  input: string; // untrusted post text
  schema: z.ZodType<T>;
  signal?: AbortSignal;
}

/** Never carries post text or model output, so it is safe to log. */
export class LlmError extends Error {
  constructor(readonly reason: 'unavailable' | 'invalid_reply') {
    super(`model call failed: ${reason}`);
    this.name = 'LlmError';
  }
}

export abstract class LlmClient {
  abstract generateJson<T>(req: JsonRequest<T>): Promise<T>;
  abstract isHealthy(): Promise<boolean>;
}
