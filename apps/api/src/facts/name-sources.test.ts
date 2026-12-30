import { describe, expect, it } from 'vitest';
import { SafeFetcher, type FetchResult } from '../fetch/safe-fetcher.js';
import { BraveSource } from './brave.source.js';
import { GleifSource } from './gleif.source.js';

const NAME = 'Quorvane Fakeco Ltd';
const signal = new AbortController().signal;
const site = (domain: string | null) => ({ status: 'found', facts: { domain } });

const brave = (body: unknown, status = 200) =>
  new BraveSource('made-up-key', async () => new Response(JSON.stringify(body), { status })).byName(NAME, signal);
const web = (...results: [url: string, title: string, description?: string][]) => ({
  type: 'search',
  web: { results: results.map(([url, title, description]) => ({ url, title, description })) },
});

const gleif = (body: unknown, status = 200) => {
  class Stub extends SafeFetcher {
    async fetch(url: string): Promise<FetchResult> {
      return { url, status, contentType: 'application/json', body: JSON.stringify(body) };
    }
  }
  return new GleifSource(new Stub()).byName(NAME, signal);
};
const register = (...values: string[]) => ({ data: values.map((value) => ({ attributes: { value } })) });

describe('Brave name search', () => {
  it('finds the website, preferring the exact domain', async () => {
    const reply = web(
      ['https://getquorvanefakeco.com/', 'Quorvane Fakeco'],
      ['https://www.quorvane-fakeco.com/about', 'About', '<strong>Quorvane</strong> <strong>Fakeco</strong> makes things'],
    );
    expect(await brave(reply)).toMatchObject(site('quorvane-fakeco.com'));
  });

  it.each<[string, string, string, string?]>([
    ['a title', 'https://made-up-news.com/1', 'QuorvaneFakeco raises money'],
    ['a description', 'https://made-up-news.com/2', 'News', 'Jobs at Quorvane Fakeco'],
    ['a url', 'https://linkedin.com/company/quorvane-fakeco', 'Profile'],
    ['a typo', 'https://made-up-news.com/3', 'Quorvan Fakeco opens an office'],
  ])('counts a mention in %s as found', async (_where, url, title, description) => {
    expect(await brave(web([url, title, description]))).toMatchObject(site(null));
  });

  it.each([web(['https://made-up-news.com/', 'Office chairs', 'Nothing here']), web(), { type: 'search' }])(
    'says not_found for a finished search without the name',
    async (reply) => {
      expect(await brave(reply)).toEqual({ status: 'not_found' });
    },
  );

  it('says error for anything else', async () => {
    for (const reply of [{}, { type: 'ErrorResponse' }, { type: 'search', web: { results: 'x' } }]) {
      expect(await brave(reply)).toEqual({ status: 'error' });
    }
    expect(await brave(web(), 429)).toEqual({ status: 'error' });
    const broken = new BraveSource('k', async () => Promise.reject(new Error('offline')));
    expect(await broken.byName(NAME, signal)).toEqual({ status: 'error' });
    expect(await new BraveSource('k').byName('Qo Ltd', signal)).toEqual({ status: 'error' });
  });
});

describe('GLEIF name search', () => {
  it.each(['QUORVANE FAKECO LIMITED', 'The Quorvane Fakeco Group PLC', 'Quorvane Fakcco Ltd'])(
    'counts %s as found, with no website',
    async (value) => {
      expect(await gleif(register('Other Made-up AG', value))).toMatchObject(site(null));
    },
  );

  it('says not_found only for a valid reply without the name', async () => {
    expect(await gleif(register('Other Made-up AG'))).toEqual({ status: 'not_found' });
    expect(await gleif(register())).toEqual({ status: 'not_found' });
  });

  it('says error for anything else', async () => {
    expect(await gleif({ errors: [] })).toEqual({ status: 'error' });
    expect(await gleif(register(), 500)).toEqual({ status: 'error' });
  });
});
