import { setTimeout as sleep } from 'node:timers/promises';
import type { Redis } from 'ioredis';
import type { SafeFetcher } from '../fetch/safe-fetcher.js';
import { CompanyFactsProvider, type CompanyFacts, type LookupResult } from './company-facts-provider.js';

const ENDPOINT = 'https://companyenrichment.abstractapi.com/v2';
const CACHE_TTL = 30 * 24 * 60 * 60;
const SPACING_MS = 1_000; // the free tier allows one request a second

const text = (value: unknown): string | null => {
  const s = typeof value === 'string' ? value.trim().slice(0, 100) : '';
  return s && !/^(?:unknown|n\/?a|null|none|-)$/i.test(s) ? s : null;
};

const count = (value: unknown): number | null => {
  const n = typeof value === 'string' && /^\d[\d,]*$/.test(value.trim()) ? Number(value.replace(/,/g, '')) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
};

function range(value: unknown): string | null {
  const found = /^([\d,]+)\s*(?:-|–|to)\s*([\d,]+)(?:\s*employees)?$/i.exec(text(value) ?? '');
  const [low, high] = [count(found?.[1]), count(found?.[2])];
  return low !== null && high !== null && low <= high ? `${low} to ${high}` : null;
}

/** Null when the reply holds nothing we recognise. */
export function readFacts(reply: unknown, domain: string): CompanyFacts | null {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
  const r = reply as Record<string, unknown>;
  const year = count(typeof r['year_founded'] === 'string' ? r['year_founded'].replace(/,/g, '') : r['year_founded']);
  const exact = count(r['employee_count']) ?? count(r['employees_count']);
  const facts: CompanyFacts = {
    domain,
    founded: year !== null && year >= 1600 && year <= new Date().getUTCFullYear() ? year : null,
    employees: range(r['employee_range']) ?? (exact === null ? null : String(exact)),
    headOffice: [text(r['city']), text(r['state']), text(r['country'])].filter(Boolean).join(', ') || null,
  };
  const named = text(r['company_name']) ?? text(r['name']);
  return named || facts.founded || facts.employees || facts.headOffice ? facts : null;
}

/** Abstract's company enrichment. It looks up by domain only. */
export class AbstractProvider extends CompanyFactsProvider {
  private nextAt = 0;

  constructor(
    private readonly fetcher: SafeFetcher,
    private readonly apiKey: string,
    private readonly redis: Redis,
  ) {
    super();
  }

  // Errors are swallowed whole: the request URL holds the key.
  async byDomain(domain: string): Promise<LookupResult> {
    if (!this.apiKey) return { status: 'error' };
    const key = `facts:abstract:${domain}`;
    try {
      const cached = await this.redis.get(key).catch(() => null);
      if (cached) return { status: 'found', facts: JSON.parse(cached) as CompanyFacts };

      const at = Math.max(Date.now(), this.nextAt);
      this.nextAt = at + SPACING_MS;
      await sleep(at - Date.now());

      const query = new URLSearchParams({ api_key: this.apiKey, domain });
      const response = await this.fetcher.fetch(`${ENDPOINT}?${query}`);
      const facts = response.status === 200 ? readFacts(JSON.parse(response.body), domain) : null;
      if (!facts) return { status: 'error' };
      await this.redis.set(key, JSON.stringify(facts), 'EX', CACHE_TTL).catch(() => {});
      return { status: 'found', facts };
    } catch {
      return { status: 'error' };
    }
  }
}
