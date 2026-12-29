import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { LlmClient, LlmError, type JsonRequest } from './llm-client.js';
import { validatedReply } from './validated-reply.js';

const TIMEOUT_MS = 90_000;

export class OllamaClient extends LlmClient {
  private readonly baseUrl: string;
  private readonly model: string;

  constructor(config: ConfigService) {
    super();
    this.baseUrl = (config.get<string>('LLM_BASE_URL') || 'http://ollama:11434').replace(/\/+$/, '');
    this.model = config.get<string>('LLM_MODEL') || 'qwen3.5:2b-q4_K_M';
  }

  generateJson<T>(req: JsonRequest<T>): Promise<T> {
    return validatedReply(req.schema, async () => {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      try {
        const response = await fetch(`${this.baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: req.signal ? AbortSignal.any([req.signal, timeout]) : timeout,
          body: JSON.stringify({
            model: this.model,
            messages: [
              { role: 'system', content: req.system },
              { role: 'user', content: req.input },
            ],
            format: z.toJSONSchema(req.schema),
            stream: false,
            think: false,
            keep_alive: -1,
            options: { temperature: 0, num_ctx: 4096 },
          }),
        });
        if (!response.ok) throw new LlmError('unavailable');
        const data = (await response.json()) as { message?: { content?: unknown } };
        return String(data.message?.content ?? '');
      } catch {
        throw new LlmError('unavailable');
      }
    });
  }

  async isHealthy(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (!response.ok) return false;
      const data = (await response.json()) as { models?: { name?: string }[] };
      return (data.models ?? []).some((m) => m.name === this.model);
    } catch {
      return false;
    }
  }
}
