import { z } from 'zod';
import type { SafeFetcher } from '../fetch/safe-fetcher.js';

export type BoardProvider = 'greenhouse' | 'lever' | 'ashby';

export interface BoardRef {
  provider: BoardProvider;
  token: string;
  eu: boolean;
  jobId: string | null;
}

export interface BoardJob {
  id: string;
  title: string;
  location: string | null;
  url: string | null;
  company: string | null;
}

const TOKEN = /^[A-Za-z0-9._%-]{1,100}$/;

/** Reads a Greenhouse, Lever or Ashby link. Anything else gives null. */
export function parseBoardUrl(raw: string): BoardRef | null {
  let url: URL;
  try {
    url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  const ref = (provider: BoardProvider, token: string | null | undefined, jobId?: string | null): BoardRef | null =>
    token && TOKEN.test(token) && !/^\.+$/.test(token)
      ? { provider, token, eu: host.includes('.eu.'), jobId: jobId || null }
      : null;

  if (/^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(host)) {
    if (parts[0] === 'embed') {
      return ref('greenhouse', url.searchParams.get('for'), url.searchParams.get('token'));
    }
    return ref('greenhouse', parts[0], parts[1] === 'jobs' ? parts[2] : null);
  }
  if (host === 'boards-api.greenhouse.io' && parts[0] === 'v1' && parts[1] === 'boards') {
    return ref('greenhouse', parts[2]);
  }
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(host)) return ref('lever', parts[0], parts[1]);
  if (/^api(?:\.eu)?\.lever\.co$/.test(host) && parts[1] === 'postings') return ref('lever', parts[2]);
  if (host === 'jobs.ashbyhq.com') return ref('ashby', parts[0], parts[1] === 'embed' ? null : parts[1]);
  if (host === 'api.ashbyhq.com' && parts[1] === 'job-board') return ref('ashby', parts[2]);
  return null;
}

export const sameBoard = (a: BoardRef, b: BoardRef) =>
  a.provider === b.provider && a.token.toLowerCase() === b.token.toLowerCase() && a.eu === b.eu;

const text = z.string().nullish();
const greenhouse = z.object({
  jobs: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
      title: z.string(),
      absolute_url: text,
      company_name: text,
      location: z.object({ name: text }).nullish(),
    }),
  ),
});
const lever = z.array(
  z.object({ id: z.string(), text: z.string(), hostedUrl: text, categories: z.object({ location: text }).nullish() }),
);
const ashby = z.object({
  jobs: z.array(z.object({ id: z.string(), title: z.string(), jobUrl: text, location: text })),
});

const webUrl = (value: string | null | undefined) => (value && /^https?:\/\//i.test(value) ? value : null);

async function getJson(fetcher: SafeFetcher, url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetcher.fetch(url, { signal });
  if (response.status !== 200) throw new Error('job list unavailable');
  return JSON.parse(response.body);
}

const LEVER_PAGE = 100;
const LEVER_MAX_PAGES = 10;

/** The board's public job list. Throws if it cannot be read in full. */
export async function listJobs(fetcher: SafeFetcher, board: BoardRef, signal: AbortSignal): Promise<BoardJob[]> {
  const token = encodeURIComponent(decodeURIComponent(board.token));
  const eu = board.eu ? '.eu' : '';
  if (board.provider === 'greenhouse') {
    const url = `https://boards-api.greenhouse.io/v1/boards/${token}/jobs`;
    return greenhouse.parse(await getJson(fetcher, url, signal)).jobs.map((j) => ({
      id: String(j.id),
      title: j.title,
      location: j.location?.name ?? null,
      url: webUrl(j.absolute_url),
      company: j.company_name ?? null,
    }));
  }
  if (board.provider === 'ashby') {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${token}`;
    return ashby.parse(await getJson(fetcher, url, signal)).jobs.map((j) => ({
      id: j.id,
      title: j.title,
      location: j.location ?? null,
      url: webUrl(j.jobUrl),
      company: null,
    }));
  }
  const jobs: BoardJob[] = [];
  for (let page = 0; page < LEVER_MAX_PAGES; page++) {
    const url = `https://api${eu}.lever.co/v0/postings/${token}?mode=json&limit=${LEVER_PAGE}&skip=${page * LEVER_PAGE}`;
    const batch = lever.parse(await getJson(fetcher, url, signal));
    jobs.push(
      ...batch.map((j) => ({
        id: j.id,
        title: j.text,
        location: j.categories?.location ?? null,
        url: webUrl(j.hostedUrl),
        company: null,
      })),
    );
    if (batch.length < LEVER_PAGE) return jobs;
  }
  throw new Error('job list too long');
}

/** Greenhouse also names the company behind a board. */
export async function boardName(fetcher: SafeFetcher, board: BoardRef, signal: AbortSignal): Promise<string | null> {
  if (board.provider !== 'greenhouse') return null;
  const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.token)}`;
  return z.object({ name: z.string() }).parse(await getJson(fetcher, url, signal)).name;
}
