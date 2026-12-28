import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeLlmClient } from './fake-llm.client.js';
import { JobReader, modelInput } from './job-reader.js';
import { LlmError } from './llm-client.js';
import { validatedReply } from './validated-reply.js';

const schema = z.object({ same: z.boolean() });
const replies = (...values: string[]) => async () => values.shift() ?? '';

describe('model reply checks', () => {
  it('retries an invalid reply once', async () => {
    await expect(validatedReply(schema, replies('nonsense', '{"same":true}'))).resolves.toEqual({ same: true });
  });

  it('throws LlmError after two invalid replies', async () => {
    await expect(validatedReply(schema, replies('{"same":"yes"}', '{}', '{"same":true}'))).rejects.toThrow(LlmError);
  });

  it('drops values the post does not contain', async () => {
    const llm = new FakeLlmClient();
    llm.replies.push({ company: 'ACME  labs', jobTitle: 'Chief Wizard', location: 'Mars' });
    const reply = await new JobReader(llm).extract('Acme Labs needs a baker.');
    expect(reply).toEqual({ company: 'ACME  labs', jobTitle: null, location: null });
  });

  it('sends the first 300 words plus later lines with a link or email', () => {
    const post = `${'word '.repeat(300)}\nignored line\nwrite to jobs@acme.test\nsee https://acme.test`;
    const sent = modelInput(post);
    expect(sent).not.toContain('ignored');
    expect(sent).toContain('jobs@acme.test');
    expect(sent).toContain('https://acme.test');
  });
});
