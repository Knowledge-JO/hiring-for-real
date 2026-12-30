import { z } from 'zod';
import type { SafeFetcher } from '../fetch/safe-fetcher.js';
import type { LookupResult } from './company-facts-provider.js';
import { mentions, tooShort } from './name-match.js';
import { found, type NameSource } from './name-search.js';

const ENDPOINT = 'https://api.gleif.org/api/v1/fuzzycompletions';

const replySchema = z.object({ data: z.array(z.object({ attributes: z.object({ value: z.string() }) })) });

export function readGleif(reply: unknown, name: string): LookupResult {
  const parsed = replySchema.safeParse(reply);
  if (!parsed.success) return { status: 'error' };
  return parsed.data.data.some((d) => mentions(name, d.attributes.value)) ? found(null) : { status: 'not_found' };
}

/** The register of legal entities. It gives no websites and misses most small companies. */
export class GleifSource implements NameSource {
  constructor(private readonly fetcher: SafeFetcher) {}

  async byName(name: string, signal: AbortSignal): Promise<LookupResult> {
    if (tooShort(name)) return { status: 'error' };
    try {
      const params = new URLSearchParams({ field: 'entity.legalName', q: name });
      const response = await this.fetcher.fetch(`${ENDPOINT}?${params}`, { signal });
      return response.status === 200 ? readGleif(JSON.parse(response.body), name) : { status: 'error' };
    } catch {
      return { status: 'error' };
    }
  }
}
