// End-to-end: the real AppModule (HTTP) and the real WorkerModule, in one process,
// sharing Redis database 15. Only the network, the facts provider and the model are stubbed.
// All companies, domains and jobs come from fixtures/made-up and are invented.
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule, type TestingModuleBuilder } from '@nestjs/testing';
import { checkStateSchema, type CheckState } from '@hiring/contract';
import { Redis } from 'ioredis';
import { CompanyFactsProvider, type LookupResult } from '../src/facts/company-facts-provider.js';
import { FetchError, SafeFetcher, type FetchResult } from '../src/fetch/safe-fetcher.js';
import { LlmClient } from '../src/llm/llm-client.js';
import { FakeLlmClient } from '../src/llm/fake-llm.client.js';

// Must be set before the app modules are loaded.
process.env.REDIS_URL = 'redis://localhost:6379/15';
process.env.WEB_ORIGIN = 'http://localhost:3000';
process.env.LLM_PROVIDER = 'fake';

const made = (path: string) => readFileSync(new URL(`../../../fixtures/made-up/${path}`, import.meta.url), 'utf8');

// Routes the stub serves: "host/path" -> body. Unknown hosts are DNS-not-found; unknown paths are 404.
const ROUTES: Record<string, { body: string; contentType: string }> = {
  'plumquist-fakeworks.com/': { body: made('sites/plumquist-fakeworks.com.html'), contentType: 'text/html' },
  'boards-api.greenhouse.io/v1/boards/plumquistfakeworks/jobs': {
    body: made('greenhouse/plumquistfakeworks.jobs.json'),
    contentType: 'application/json',
  },
  'ferncroft-pretendworks.com/': { body: made('sites/ferncroft-pretendworks.com.html'), contentType: 'text/html' },
  'api.lever.co/v0/postings/ferncroftpretendworks': {
    body: made('lever/ferncroftpretendworks.postings.json'),
    contentType: 'application/json',
  },
  'api.ashbyhq.com/posting-api/job-board/quorvanefakeco': {
    body: made('ashby/quorvanefakeco.job-board.json'),
    contentType: 'application/json',
  },
};
const KNOWN_HOSTS = new Set(Object.keys(ROUTES).map((route) => route.split('/')[0]));

class StubFetcher extends SafeFetcher {
  async fetch(url: string): Promise<FetchResult> {
    const target = new URL(url);
    if (!KNOWN_HOSTS.has(target.hostname)) throw new FetchError('dns_not_found');
    const route = ROUTES[`${target.hostname}${target.pathname}`];
    if (!route) return { url: target.href, status: 404, contentType: 'text/plain', body: '' };
    return { url: target.href, status: 200, contentType: route.contentType, body: route.body };
  }
}

// Facts: the two real-looking made-up companies are found by domain. Nothing is found by name.
class StubFacts extends CompanyFactsProvider {
  async byDomain(domain: string): Promise<LookupResult> {
    if (domain === 'plumquist-fakeworks.com') {
      return { status: 'found', facts: { domain, founded: 2016, employees: '51 to 200', headOffice: 'Fakeville' } };
    }
    return { status: 'not_found' };
  }
  override async byName(): Promise<LookupResult> {
    return { status: 'not_found' };
  }
}

const POSTS = {
  real: made('posts/real-greenhouse.txt'),
  unsure: made('posts/unsure-lever.txt'),
  fluke: made('posts/fluke-ashby.txt'),
  noCompany: made('posts/no-company.txt'),
};
// One distinctive sentence from each pasted post body. None of them may be stored in Redis afterwards.
const PHRASES = [
  'runs the build farm and the internal tooling',
  'standing desk budget',
  'Send your CV to careers@quorvane-fakeco.com',
  'We ship a scheduling product used by clinics',
];

const END = ['done', 'failed', 'needs_text', 'needs_company'];
const admin = new Redis(process.env.REDIS_URL!);
const llm = new FakeLlmClient();
const fetcher = new StubFetcher();
const facts = new StubFacts();

let app: INestApplication;
let worker: TestingModule;
let base: string;
const seen: CheckState[] = [];

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function create(input: string): Promise<string> {
  const response = await call('POST', '/checks', { input });
  expect(response.status).toBe(202);
  return ((await response.json()) as { id: string }).id;
}

async function current(id: string): Promise<CheckState> {
  const response = await call('GET', `/checks/${id}`);
  expect(response.status).toBe(200);
  const state = checkStateSchema.parse(await response.json());
  seen.push(state);
  return state;
}

/** Polls until the check reaches one of the given statuses. */
async function waitFor(id: string, statuses: string[]): Promise<CheckState> {
  const deadline = Date.now() + 25_000;
  for (;;) {
    const state = await current(id);
    if (statuses.includes(state.status)) return state;
    if (state.status === 'failed' || Date.now() > deadline) {
      throw new Error(`check ${id} stopped at ${state.status} (${state.error ?? 'no error code'})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Reads the SSE stream until an end status, validating every event. */
async function streamUntilEnd(id: string): Promise<CheckState[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const states: CheckState[] = [];
  try {
    const response = await fetch(`${base}/checks/${id}/events`, { signal: controller.signal });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue; // heartbeat
        const state = checkStateSchema.parse(JSON.parse(line.slice('data: '.length)));
        states.push(state);
        if (END.includes(state.status)) {
          await reader.cancel();
          return states;
        }
      }
    }
    throw new Error('SSE stream closed before an end status');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** Every key, type and value in database 15, as one string. */
async function dumpRedis(): Promise<string> {
  const parts: string[] = [];
  for (const key of await admin.keys('*')) {
    parts.push(key);
    const type = await admin.type(key);
    if (type === 'string') parts.push((await admin.get(key)) ?? '');
    else if (type === 'hash') parts.push(JSON.stringify(await admin.hgetall(key)));
    else if (type === 'list') parts.push(JSON.stringify(await admin.lrange(key, 0, -1)));
    else if (type === 'set') parts.push(JSON.stringify(await admin.smembers(key)));
    else if (type === 'zset') parts.push(JSON.stringify(await admin.zrange(key, 0, -1)));
    else if (type === 'stream') parts.push(JSON.stringify(await admin.xrange(key, '-', '+')));
  }
  return parts.join('\n');
}

beforeAll(async () => {
  await admin.flushdb(); // database 15 only, because REDIS_URL names it
  const { AppModule } = await import('../src/app.module.js');
  const { WorkerModule } = await import('../src/worker.module.js');
  const overrides = (builder: TestingModuleBuilder) =>
    builder
      .overrideProvider(SafeFetcher).useValue(fetcher)
      .overrideProvider(CompanyFactsProvider).useValue(facts)
      .overrideProvider(LlmClient).useValue(llm);

  const apiModule = await overrides(Test.createTestingModule({ imports: [AppModule] })).compile();
  app = apiModule.createNestApplication();
  await app.init();
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;

  worker = await overrides(Test.createTestingModule({ imports: [WorkerModule] })).compile();
  await worker.init();
}, 60_000);

afterAll(async () => {
  await app?.close();
  await worker?.close();
  await admin.flushdb();
  await admin.quit();
}, 30_000);

describe('checks end to end (made-up companies, FakeLlmClient)', () => {
  it('real: a Greenhouse job that the company site links to', async () => {
    const id = await create(POSTS.real);
    const states = await streamUntilEnd(id);
    const last = states.at(-1)!;
    expect(last.status).toBe('done');
    expect(last.result).toMatchObject({
      verdict: 'real',
      reason: 'JOB_ON_COMPANY_SITE',
      jobTitle: 'Platform Engineer',
      company: 'Plumquist Fakeworks',
      jobUrl: 'https://job-boards.greenhouse.io/plumquistfakeworks/jobs/4001',
    });
    expect(last.result!.facts).toMatchObject({ jobOnCompanySite: true, founded: 2016, openJobs: 2 });
  }, 30_000);

  it('unsure: a Lever job list is read and the job is not on it', async () => {
    const id = await create(POSTS.unsure);
    const state = await waitFor(id, ['done']);
    expect(state.result).toMatchObject({
      verdict: 'unsure',
      reason: 'JOB_NOT_ON_SITE',
      jobTitle: 'Senior Data Architect',
      company: 'Ferncroft Pretendworks',
      jobUrl: null,
    });
  }, 30_000);

  it('fluke: an Ashby job whose company has no site, after the person gives the name', async () => {
    const id = await create(POSTS.fluke);
    const waiting = await waitFor(id, ['needs_company']);
    expect(waiting.company).toBe('Quorvane Fakeco');
    expect(waiting.result).toBeNull();

    const answered = await call('POST', `/checks/${id}/company`, { company: 'Quorvane Fakeco' });
    expect(answered.status).toBe(202);
    const state = await waitFor(id, ['done']);
    expect(state.result).toMatchObject({
      verdict: 'fluke',
      reason: 'COMPANY_NOT_FOUND',
      jobTitle: 'Staff Analyst',
      company: 'Quorvane Fakeco',
    });
  }, 30_000);

  it('no company named: needs_company, then skip gives unsure COMPANY_NOT_NAMED', async () => {
    const id = await create(POSTS.noCompany);
    const waiting = await waitFor(id, ['needs_company']);
    expect(waiting.company).toBeNull();

    const answered = await call('POST', `/checks/${id}/company`, { skip: true });
    expect(answered.status).toBe(202);
    const state = await waitFor(id, ['done']);
    expect(state.result).toMatchObject({ verdict: 'unsure', reason: 'COMPANY_NOT_NAMED', company: null });
  }, 30_000);

  it('every state the API returned passed checkStateSchema', () => {
    expect(seen.length).toBeGreaterThan(0);
    for (const state of seen) expect(() => checkStateSchema.parse(state)).not.toThrow();
  });

  it('after the checks end, no key or value in Redis database 15 holds a phrase from a pasted post', async () => {
    const dump = (await dumpRedis()).toLowerCase();
    expect(dump).toContain('check:'); // the check records are there, so the dump is not empty
    for (const phrase of PHRASES) expect(dump).not.toContain(phrase.toLowerCase());
  });
});
