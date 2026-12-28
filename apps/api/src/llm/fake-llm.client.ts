import { LlmClient, LlmError, type JsonRequest } from './llm-client.js';
import { validatedReply } from './validated-reply.js';

/**
 * Stands in for a model. A test can queue `replies` (any value; it still goes
 * through the schema check) or set `down`. Otherwise simple text rules answer.
 */
export class FakeLlmClient extends LlmClient {
  replies: unknown[] = [];
  down = false;

  async generateJson<T>(req: JsonRequest<T>): Promise<T> {
    if (this.down) throw new LlmError('unavailable');
    const reply = this.replies.length ? this.replies.shift() : guess(req.input);
    return validatedReply(req.schema, async () => JSON.stringify(reply));
  }

  async isHealthy(): Promise<boolean> {
    return !this.down;
  }
}

function guess(input: string): unknown {
  const text = input.replace(/^<post>\n|\n<\/post>$/g, '');
  if (text.startsWith('{')) {
    const { first, second } = JSON.parse(text) as { first: string; second: string };
    return { same: first.toLowerCase().trim() === second.toLowerCase().trim() };
  }
  const field = (label: string) =>
    new RegExp(`^[ \\t]*(?:${label})[ \\t]*:[ \\t]*(.+)$`, 'im').exec(text)?.[1]?.trim() ?? null;
  const hiring = /^[ \t]*(.{2,60}?) is (?:hiring|looking for) (?:an? )?(.{2,80}?)(?: in ([^.\n]{2,60}))?[.!]?[ \t]*$/im.exec(text);
  return {
    company: field('company') ?? hiring?.[1]?.trim() ?? null,
    jobTitle: field('job title|title|role|position') ?? hiring?.[2]?.trim() ?? null,
    location: field('location') ?? hiring?.[3]?.trim() ?? null,
  };
}
