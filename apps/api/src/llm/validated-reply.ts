import type { z } from 'zod';
import { LlmError } from './llm-client.js';

/** Checks the raw reply against the schema and asks once more if it is invalid. */
export async function validatedReply<T>(schema: z.ZodType<T>, ask: () => Promise<string>): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await ask();
    try {
      const parsed = schema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON.
    }
  }
  throw new LlmError('invalid_reply');
}
