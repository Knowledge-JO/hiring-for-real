import { load } from 'cheerio';
import { robotsAllows } from '../fetch/robots.js';
import type { FetchResult, SafeFetcher } from '../fetch/safe-fetcher.js';
import { companyDomain } from '../reading/domains.js';
import { jobPostings, pageLinks } from '../reading/page.js';
import { parseBoardUrl, sameBoard, type BoardJob, type BoardRef } from './boards.js';

export const MAX_PAGES = 5;
const MAX_DEPTH = 2;

const CAREERS = /career|jobs?\b|join|hiring|vacanc|openings|positions|work[-_ ]?(?:with|at|for)/i;
const JOB_SEGMENT = /^(?:(?:[a-z]+-)*(?:careers?|jobs?|openings|positions|vacancies|vacancy|opportunities|roles)|join(?:-?us)?|work-with-us)$/;
const JOB_QUERY = ['jobid', 'job_id', 'gh_jid', 'job', 'jid', 'vacancy', 'posting'];
/** Sections that never hold a job list. */
const NOT_A_LIST = /^(?:blog|news|stories|story|articles?|press|resources|events|benefits|perks|culture|life|values|faqs?|guides?|insights|podcasts?|privacy|terms)(?:-.*)?$/;
/** Pages under a job path that are never one job. */
const NOT_A_JOB = /^(?:category|categories|tags?|teams?|departments?|locations?|authors?)$/;
const FILE = /\.(?:pdf|docx?|png|jpe?g|gif|svg|zip|mp4|xml|ics)$/i;
const OTHER_HIRING_TOOL = /(?:^|\.)(?:workable|smartrecruiters|myworkdayjobs|bamboohr|breezy|recruitee|jobvite|icims|teamtailor|personio)\./i;

const ROLE =
  /\b(?:engineer|developer|programmer|manager|analyst|designer|scientist|specialist|coordinator|consultant|administrator|architect|director|officer|lead|intern|associate|assistant|executive|representative|recruiter|accountant|technician|writer|editor|marketer|strategist|researcher|advisor|adviser|supervisor|nurse|teacher|driver|operator|clerk|agent|controller|counsel|attorney|lawyer|president|tester|barista|chef|cook|cashier|mechanic|electrician|physician|therapist|pharmacist|planner|buyer|auditor|paralegal|receptionist|instructor|producer|animator|artist|welder|installer|head of)\b/i;
const NOT_TITLE_START =
  /^(?:how|why|what|when|meet|about|our|your|join|life|a day|becoming|hiring|hire|contact|talk|ask|read|view|see|apply|learn|find|explore|become|download|watch|introducing|welcome|celebrating)\b/i;
const NOT_TITLE =
  /[?!]|\b(?:handbook|guide|blog|story|stories|podcast|webinar|spotlight|interview(?:s|ing)?|testimonial|case study|report|whitepaper|ebook|newsletter|day in|closed|filled|expired|no longer)\b/i;

export const looksLikeJobTitle = (text: string): boolean =>
  text.length <= 120 && text.split(/\s+/).length <= 14 && ROLE.test(text) && !NOT_TITLE_START.test(text) && !NOT_TITLE.test(text);

function segments(url: URL): string[] {
  const host = url.hostname.split('.')[0] ?? '';
  const path = url.pathname.toLowerCase().split('/').filter(Boolean);
  return /^(?:careers|jobs)$/.test(host) ? [host, ...path] : path;
}

/** A URL shaped like a single job's own page. */
export function isJobUrl(url: URL): boolean {
  const parts = segments(url);
  if (parts.some((p) => NOT_A_LIST.test(p) || NOT_A_JOB.test(p))) return false;
  if (JOB_QUERY.some((name) => url.searchParams.get(name))) return true;
  const last = parts.at(-1);
  return !!last && !JOB_SEGMENT.test(last) && parts.slice(0, -1).some((p) => JOB_SEGMENT.test(p));
}

interface PageRead {
  jobs: BoardJob[];
  /** Pages worth reading next. `maybeJob` ones may be a job we could not name. */
  follow: { url: string; maybeJob: boolean }[];
  /** The page shows that there may be jobs this scan cannot see. */
  uncertain: boolean;
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

export function readCareersPage(html: string, pageUrl: string, domain: string, isHome = false): PageRead {
  const read: PageRead = { jobs: [], follow: [], uncertain: false };
  const job = (url: string, title: string, location: string | null) =>
    read.jobs.push({ id: url, title, location, url, company: null });

  for (const posting of jobPostings(html)) {
    if (!posting.title) continue;
    if (posting.validThrough && Date.parse(posting.validThrough) < Date.now()) continue;
    let url = pageUrl;
    try {
      const own = posting.url ? new URL(posting.url, pageUrl) : null;
      if (own && /^https?:$/.test(own.protocol) && companyDomain(own.href) === domain) url = own.href;
    } catch {
      // A broken url in the data: the page itself is the link.
    }
    job(url, posting.title, posting.location);
  }

  const $ = load(html);
  $('script,style,noscript,template,svg').remove();
  if (!isHome && $('button,a').toArray().some((e) => /^(?:load|show|view|see) more\b/i.test(clean($(e).text())))) {
    read.uncertain = true;
  }

  for (const element of $('a[href]').toArray()) {
    const anchor = $(element);
    let url: URL;
    try {
      url = new URL(anchor.attr('href')!, pageUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    url.hash = '';

    const pieces: string[] = [];
    anchor.find('*').addBack().contents().each((_, node) => {
      if (node.type === 'text' && node.data.trim()) pieces.push(clean(node.data));
    });
    const whole = clean(anchor.text());
    const heading = clean(anchor.find('h1,h2,h3,h4,h5,h6').first().text());
    const first = pieces.length > 1 ? pieces[0]! : '';
    const title = heading || (looksLikeJobTitle(first) ? first : pieces.join(' '));
    const menu =
      anchor.closest('nav,footer,aside,[role="navigation"],[role="menu"]').length > 0 ||
      (anchor.closest('header').length > 0 && anchor.closest('article,li,main,section').length === 0);
    const named = !menu && looksLikeJobTitle(title);

    if (companyDomain(url.href) !== domain) {
      if (!isHome && !menu && (named || OTHER_HIRING_TOOL.test(url.hostname))) read.uncertain = true;
      continue;
    }
    if (url.href === pageUrl) continue;

    const jobUrl = isJobUrl(url);
    if (jobUrl && named) {
      job(url.href, title, null);
      continue;
    }
    const paged = url.searchParams.has('page') && /^(?:next|older|more|›|»|\d+)\b/i.test(whole);
    const careers = CAREERS.test(`${url.hostname.split('.')[0]} ${url.pathname} ${whole}`);
    if (!paged && !careers && !jobUrl) {
      // A job title that leads somewhere unexpected: perhaps a job we cannot confirm.
      if (!isHome && named) read.uncertain = true;
      continue;
    }
    if (segments(url).some((p) => NOT_A_LIST.test(p))) continue;
    if (FILE.test(url.pathname)) {
      if (jobUrl && !menu) read.uncertain = true;
      continue;
    }
    read.follow.push({ url: url.href, maybeJob: jobUrl && !menu });
  }
  return read;
}

export interface Scan {
  boards: BoardRef[];
  jobs: BoardJob[];
  /** No needed page failed or was cut off. */
  pagesRead: boolean;
  /** pagesRead, real job entries seen, and nothing hinting at jobs that were missed. */
  listRead: boolean;
}

async function quietFetch(fetcher: SafeFetcher, url: string, signal: AbortSignal): Promise<FetchResult | null> {
  try {
    return await fetcher.fetch(url, { signal });
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

const ok = (page: FetchResult) => page.status >= 200 && page.status < 300;
const visitKey = (url: string) => url.replace(/#.*$/, '').replace(/\/+(?=\?|$)/, '');

/**
 * Reads the homepage, then careers pages on the same domain: at most MAX_PAGES,
 * MAX_DEPTH links deep. Stops early once a supported job board is found.
 */
export async function scanCareers(
  fetcher: SafeFetcher,
  home: FetchResult | null,
  siteDomain: string,
  signal: AbortSignal,
): Promise<Scan> {
  const unread: Scan = { boards: [], jobs: [], pagesRead: false, listRead: false };
  if (!home) return unread;
  const redirected = parseBoardUrl(home.url);
  if (redirected) return { boards: [redirected], jobs: [], pagesRead: true, listRead: false };
  if (!ok(home)) return unread;

  const domain = companyDomain(home.url) ?? siteDomain;
  const boards: BoardRef[] = [];
  const jobs = new Map<string, BoardJob>();
  let pagesRead = true;
  let uncertain = false;

  const addBoards = (found: BoardRef[]) => {
    for (const board of found) if (!boards.some((b) => sameBoard(b, board))) boards.push(board);
  };

  interface Target {
    url: string;
    depth: number;
    maybeJob: boolean;
  }
  const queue: Target[] = [];
  const seen = new Set([visitKey(home.url)]);
  const weight = (t: Target) => (t.maybeJob ? 2 : /career|jobs|openings|positions|vacanc/i.test(t.url) ? 0 : 1);

  const take = (page: FetchResult, depth: number) => {
    addBoards(pageLinks(page.body, page.url).boards);
    const read = readCareersPage(page.body, page.url, domain, depth === 0);
    for (const job of read.jobs) jobs.set(`${job.url} ${job.title}`, job);
    uncertain ||= read.uncertain;
    for (const next of read.follow) {
      const key = visitKey(next.url);
      if (seen.has(key)) continue;
      if (depth >= MAX_DEPTH) pagesRead = false;
      else {
        seen.add(key);
        queue.push({ ...next, depth: depth + 1 });
      }
    }
    return read;
  };
  take(home, 0);

  const robots = new Map<string, FetchResult | null>();
  const allowed = async (target: string) => {
    const url = new URL(target);
    if (!robots.has(url.origin)) robots.set(url.origin, await quietFetch(fetcher, `${url.origin}/robots.txt`, signal));
    const file = robots.get(url.origin);
    if (!file) return false;
    if (ok(file)) return robotsAllows(file.body, url.pathname + url.search);
    return file.status >= 400 && file.status < 500;
  };

  let fetched = 0;
  while (queue.length && fetched < MAX_PAGES) {
    queue.sort((a, b) => a.depth - b.depth || weight(a) - weight(b));
    const target = queue.shift()!;
    if (!(await allowed(target.url))) {
      pagesRead = false;
      continue;
    }
    fetched++;
    const page = await quietFetch(fetcher, target.url, signal);
    const board = page ? parseBoardUrl(page.url) : null;
    if (board) addBoards([board]);
    else if (!page || !ok(page) || companyDomain(page.url) !== domain || !(await allowed(page.url))) {
      pagesRead = false;
    } else {
      seen.add(visitKey(page.url));
      const read = take(page, target.depth);
      if (target.maybeJob && !read.jobs.length && !read.follow.length) uncertain = true;
    }
    if (boards.length) return { boards, jobs: [], pagesRead, listRead: false };
  }
  if (boards.length) return { boards, jobs: [], pagesRead, listRead: false };
  if (queue.length) pagesRead = false;
  const found = [...jobs.values()];
  return { boards, jobs: found, pagesRead, listRead: pagesRead && !uncertain && found.length > 0 };
}
