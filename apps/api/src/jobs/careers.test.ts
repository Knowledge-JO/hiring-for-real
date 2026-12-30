import { describe, expect, it } from 'vitest';
import { SafeFetcher, type FetchResult } from '../fetch/safe-fetcher.js';
import { MAX_PAGES, readCareersPage, scanCareers } from './careers.js';

const site = 'https://acme-made-up.com';
const read = (body: string) => readCareersPage(body, `${site}/careers`, 'acme-made-up.com');
const titles = (body: string) => read(body).jobs.map((j) => j.title);
const ld = (data: object) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

describe('careers page job matching', () => {
  it('takes links to individual jobs and JobPosting data', () => {
    const html = `
      <ul><li><a href="/careers/senior-engineer-42"><h3>Senior Engineer</h3><p>Berlin</p></a></li>
      <li><a href="/jobs/123"><span>Data Analyst</span><span>Remote</span></a></li></ul>
      ${ld({ '@graph': [{ '@type': 'JobPosting', title: 'Office Manager' }] })}`;
    expect(titles(html)).toEqual(['Office Manager', 'Senior Engineer', 'Data Analyst']);
  });

  it.each([
    ['a page heading', '<h1>Software Engineer</h1><h2><span>Senior Engineer</span></h2>'],
    ['a menu item', '<nav><a href="/careers/software-engineer">Software Engineer</a></nav>'],
    ['a footer item', '<footer><a href="/jobs/1">Software Engineer</a></footer>'],
    ['a generic link', '<a href="/careers/engineering">Engineering</a><a href="/careers/all">Careers</a>'],
    ['a department page', '<a href="/careers/teams/engineer">Software Engineer</a>'],
    ['a blog post', '<a href="/blog/careers/software-engineer">Software Engineer</a>'],
    ['a blog post under careers', '<a href="/careers/blog/x">Software Engineer</a>'],
    ['an article title', '<a href="/careers/engineer-life">Meet our Software Engineer</a>'],
    ['a question', '<a href="/careers/x">What does a Software Engineer do?</a>'],
    ['a plain page', '<a href="/about/software-engineer">Software Engineer</a>'],
    ['another company', '<a href="https://other-made-up.com/jobs/1">Software Engineer</a>'],
    ['an expired posting', ld({ '@type': 'JobPosting', title: 'Engineer', validThrough: '2001-01-01' })],
  ])('never takes %s', (_name, html) => {
    expect(titles(html)).toEqual([]);
  });
});

describe('careers page scan', () => {
  const stub = (pages: Record<string, string>) => {
    const fetched: string[] = [];
    class Stub extends SafeFetcher {
      async fetch(url: string): Promise<FetchResult> {
        const path = new URL(url).pathname;
        fetched.push(path);
        const body = pages[path];
        return { url, status: body === undefined ? 404 : 200, contentType: 'text/html', body: body ?? '' };
      }
    }
    const scan = () => {
      const home = { url: `${site}/`, status: 200, contentType: 'text/html', body: pages['/'] ?? '' };
      return scanCareers(new Stub(), home, 'acme-made-up.com', new AbortController().signal);
    };
    return { scan, fetched };
  };
  const home = '<nav><a href="/careers">Careers</a></nav>';
  const job = '<a href="/careers/openings/engineer-1">Software Engineer</a>';

  it('reads a list two links deep', async () => {
    const { scan } = stub({ '/': home, '/careers': '<a href="/careers/openings">Open positions</a>', '/careers/openings': job });
    const result = await scan();
    expect(result.jobs.map((j) => j.url)).toEqual([`${site}/careers/openings/engineer-1`]);
    expect(result.listRead).toBe(true);
  });

  it('is not read without job entries', async () => {
    expect((await stub({ '/': home, '/careers': '<h1>Engineer</h1>' }).scan()).listRead).toBe(false);
  });

  it('is not read when a needed page fails, or robots.txt forbids it', async () => {
    const links = `${job}<a href="/careers/openings">More openings</a>`;
    expect((await stub({ '/': home, '/careers': links }).scan()).listRead).toBe(false);
    const forbidden = stub({ '/': home, '/careers': job, '/robots.txt': 'User-agent: *\nDisallow: /careers' });
    expect(await forbidden.scan()).toMatchObject({ jobs: [], listRead: false });
    expect(forbidden.fetched).not.toContain('/careers');
  });

  it('stops at the page limit and says the list is cut off', async () => {
    const many = Array.from({ length: 8 }, (_, i) => `<a href="/careers-${i}">Jobs ${i}</a>`).join('');
    const pages = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`/careers-${i}`, job]));
    const { scan, fetched } = stub({ ...pages, '/': many });
    expect((await scan()).listRead).toBe(false);
    expect(fetched.filter((p) => p !== '/robots.txt')).toHaveLength(MAX_PAGES);
  });

  it('is cut off by a third link', async () => {
    const { scan } = stub({
      '/': home,
      '/careers': `${job}<a href="/careers/openings">Openings</a>`,
      '/careers/openings': '<a href="/careers/more/jobs">More jobs</a>',
    });
    expect((await scan()).listRead).toBe(false);
  });
});
