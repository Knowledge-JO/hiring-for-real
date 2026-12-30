import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { SafeFetcher } from '../fetch/safe-fetcher.js';
import { REDIS } from '../redis/redis.module.js';

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const BOOTSTRAP_TTL = 7 * 24 * 60 * 60;
const DATE_TTL = 30 * 24 * 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const bootstrapSchema = z.object({ services: z.array(z.tuple([z.array(z.string()), z.array(z.string())])) });
const domainSchema = z.object({ events: z.array(z.unknown()) });
const registrationSchema = z.object({
  eventAction: z.literal('registration'),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}(?:$|[Tt ])/),
});

/** The registration date in an RDAP domain reply, or null. */
export function registrationDate(reply: unknown, now = Date.now()): Date | null {
  const parsed = domainSchema.safeParse(reply);
  if (!parsed.success) return null;
  for (const each of parsed.data.events) {
    const event = registrationSchema.safeParse(each);
    if (!event.success) continue;
    const written = event.data.eventDate;
    const date = new Date(written);
    // Date() rolls "02-30" over into March, so the day is checked on its own.
    const day = new Date(written.slice(0, 10));
    if (Number.isNaN(date.getTime()) || Number.isNaN(day.getTime())) return null;
    if (day.toISOString().slice(0, 10) !== written.slice(0, 10)) return null;
    return date.getUTCFullYear() >= 1985 && date.getTime() <= now ? date : null;
  }
  return null;
}

/** The RDAP base URL for a domain's TLD, or null if IANA lists none. */
export function rdapBase(bootstrap: unknown, domain: string): string | null {
  const parsed = bootstrapSchema.safeParse(bootstrap);
  if (!parsed.success) return null;
  const tld = domain.split('.').at(-1);
  const urls = parsed.data.services.find(([tlds]) => tlds.some((t) => t.toLowerCase() === tld))?.[1] ?? [];
  const url = urls.find((u) => u.startsWith('https://')) ?? urls[0];
  return url ? `${url.replace(/\/+$/, '')}/` : null;
}

export interface Age {
  websiteSince: number;
  domainAgeDays: number;
}

@Injectable()
export class WebsiteAge {
  constructor(
    private readonly fetcher: SafeFetcher,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Null whenever the date cannot be learned. */
  async lookup(domain: string, signal: AbortSignal): Promise<Age | null> {
    try {
      const date = await this.registered(new URL(`http://${domain}`).hostname, signal);
      if (!date) return null;
      return { websiteSince: date.getUTCFullYear(), domainAgeDays: Math.floor((Date.now() - date.getTime()) / DAY_MS) };
    } catch {
      return null;
    }
  }

  private async registered(domain: string, signal: AbortSignal): Promise<Date | null> {
    const key = `rdap:domain:${domain}`;
    const cached = await this.redis.get(key);
    if (cached) return new Date(cached);
    const base = rdapBase(await this.bootstrap(signal), domain);
    if (!base) return null;
    const date = registrationDate(await this.json(`${base}domain/${encodeURIComponent(domain)}`, signal));
    if (date) await this.redis.set(key, date.toISOString(), 'EX', DATE_TTL);
    return date;
  }

  private async bootstrap(signal: AbortSignal): Promise<unknown> {
    const cached = await this.redis.get('rdap:bootstrap');
    if (cached) return JSON.parse(cached);
    const fresh = bootstrapSchema.parse(await this.json(BOOTSTRAP_URL, signal));
    await this.redis.set('rdap:bootstrap', JSON.stringify(fresh), 'EX', BOOTSTRAP_TTL);
    return fresh;
  }

  private async json(url: string, signal: AbortSignal): Promise<unknown> {
    const response = await this.fetcher.fetch(url, { signal });
    if (response.status !== 200) throw new Error('lookup unavailable');
    return JSON.parse(response.body);
  }
}
