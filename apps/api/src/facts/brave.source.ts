import { load } from 'cheerio';
import { z } from 'zod';
import { companyDomain, matchesName, resemblesName } from '../reading/domains.js';
import type { LookupResult } from './company-facts-provider.js';
import { mentions, names, tooShort } from './name-match.js';
import { found, type NameSource } from './name-search.js';

const ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';

const replySchema = z.object({
  type: z.literal('search'),
  web: z
    .object({
      results: z
        .array(z.object({ title: z.string(), url: z.string(), description: z.string().optional() }))
        .optional(),
    })
    .optional(),
});

// Brave marks matched words with tags and escapes characters.
const readable = (html: string) => load(html.replace(/<[^>]*>/g, ''), null, false).text();

function decoded(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

// The name must not turn into a search operator: "-word" would hide the company.
const query = (name: string) =>
  name
    .replace(/["“”:]/g, ' ')
    .replace(/(^|\s)[-+]+/g, '$1')
    .replace(/\b(?:AND|OR|NOT)\b/g, (word) => word.toLowerCase())
    .replace(/\s+/g, ' ')
    .trim();

export function readBrave(reply: unknown, name: string): LookupResult {
  const parsed = replySchema.safeParse(reply);
  if (!parsed.success) return { status: 'error' };
  const results = (parsed.data.web?.results ?? []).map((r) => ({
    url: r.url,
    title: readable(r.title),
    description: readable(r.description ?? ''),
  }));
  const sites = results.flatMap((r) => {
    const domain = companyDomain(r.url);
    const named = names(name, r.title) || names(name, r.description);
    return domain && resemblesName(domain, name) && named ? [domain] : [];
  });
  const site = sites.find((domain) => matchesName(domain, name)) ?? sites[0];
  if (site) return found(site);
  const mentioned = results.some((r) => [r.title, decoded(r.url), r.description].some((text) => mentions(name, text)));
  return mentioned ? found(null) : { status: 'not_found' };
}

export class BraveSource implements NameSource {
  constructor(
    private readonly apiKey: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  // Replies are not cached. Errors are swallowed whole, so the key cannot reach a log.
  async byName(name: string, signal: AbortSignal): Promise<LookupResult> {
    if (tooShort(name)) return { status: 'error' };
    try {
      const params = new URLSearchParams({ q: query(name), count: '20', spellcheck: 'false' });
      const response = await this.request(`${ENDPOINT}?${params}`, {
        headers: { accept: 'application/json', 'X-Subscription-Token': this.apiKey },
        redirect: 'error',
        signal,
      });
      return response.status === 200 ? readBrave(await response.json(), name) : { status: 'error' };
    } catch {
      return { status: 'error' };
    }
  }
}
