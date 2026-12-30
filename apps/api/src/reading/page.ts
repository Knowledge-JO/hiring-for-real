import { load } from 'cheerio';
import { parseBoardUrl, type BoardRef } from '../jobs/boards.js';

export interface Posting {
  title: string | null;
  company: string | null;
  location: string | null;
  companyUrl: string | null;
}

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null;

function findJobPostings(node: unknown, depth = 0, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (!node || typeof node !== 'object' || depth > 5) return found;
  if (!Array.isArray(node)) {
    const type = (node as Record<string, unknown>)['@type'];
    if ([type].flat().includes('JobPosting')) {
      found.push(node as Record<string, unknown>);
      return found;
    }
  }
  for (const child of Object.values(node)) findJobPostings(child, depth + 1, found);
  return found;
}

export interface ListedPosting extends Posting {
  url: string | null;
  validThrough: string | null;
}

/** Every `JobPosting` in the page's JSON-LD. */
export function jobPostings(html: string): ListedPosting[] {
  const $ = load(html);
  const jobs: ListedPosting[] = [];
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    let data: unknown;
    try {
      data = JSON.parse($(script).text());
    } catch {
      continue;
    }
    for (const job of findJobPostings(data)) {
      const org = job['hiringOrganization'] as Record<string, unknown> | string | undefined;
      const place = [job['jobLocation']].flat()[0] as { address?: Record<string, unknown> } | undefined;
      jobs.push({
        title: str(job['title']),
        company: typeof org === 'string' ? str(org) : str(org?.['name']),
        location: str(place?.address?.['addressLocality']),
        companyUrl: typeof org === 'object' ? (str(org['sameAs']) ?? str(org['url'])) : null,
        url: str(job['url']),
        validThrough: str(job['validThrough']),
      });
    }
  }
  return jobs;
}

/** The first `JobPosting`, if the page has one. */
export function jobPosting(html: string): Posting | null {
  const [job] = jobPostings(html);
  if (!job) return null;
  const { title, company, location, companyUrl } = job;
  return { title, company, location, companyUrl };
}

export function pageText(html: string): { text: string; hasPasswordField: boolean } {
  const $ = load(html);
  const hasPasswordField = $('input[type="password"]').length > 0;
  $('script,style,noscript,template,svg').remove();
  $('br,p,div,li,tr,h1,h2,h3,h4,h5,h6,section,article,header,footer').append('\n');
  const text = $('body')
    .text()
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[\n ]*/g, '\n')
    .trim();
  return { text, hasPasswordField };
}

export interface Link {
  url: string;
  label: string;
}

export function pageLinks(html: string, base: string): { boards: BoardRef[]; anchors: Link[] } {
  const $ = load(html);
  const absolute = (href: string | undefined) => {
    try {
      return href ? new URL(href, base).href : null;
    } catch {
      return null;
    }
  };
  const anchors: Link[] = [];
  const urls: string[] = [];
  $('a[href],iframe[src],script[src]').each((_, element) => {
    const url = absolute($(element).attr('href') ?? $(element).attr('src'));
    if (!url) return;
    urls.push(url);
    if ($(element).is('a')) anchors.push({ url, label: $(element).text().trim().slice(0, 100) });
  });
  const boards = urls.map(parseBoardUrl).filter((b): b is BoardRef => b !== null);
  return { boards, anchors };
}
