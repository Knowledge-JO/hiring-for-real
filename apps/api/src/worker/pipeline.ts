import { Injectable } from '@nestjs/common';
import type { AnswerCompany, CheckResult, CheckStatus } from '@hiring/contract';
import { CompanyFactsProvider, type CompanyFacts, type LookupResult } from '../facts/company-facts-provider.js';
import { abortable } from '../fetch/net-safe-fetcher.js';
import { robotsAllows } from '../fetch/robots.js';
import { FetchError, SafeFetcher, type FetchResult } from '../fetch/safe-fetcher.js';
import { boardName, listJobs, parseBoardUrl, sameBoard, type BoardJob, type BoardRef } from '../jobs/boards.js';
import { MATCH, MAYBE, titleSimilarity } from '../jobs/title-match.js';
import { JobReader, mustAppear } from '../llm/job-reader.js';
import { LlmError } from '../llm/llm-client.js';
import { companyDomain, domainsInText, matchesName, normaliseName, resemblesName, typedAnswer } from '../reading/domains.js';
import { jobPosting, pageLinks, pageText, type Link, type Posting } from '../reading/page.js';
import { pickVerdict, type Lookup } from '../verdict/verdict.js';

/** What is kept from the post once its text is gone. */
export interface Saved {
  title: string | null;
  company: string | null;
  location: string | null;
  board: BoardRef | null;
  fromUrl: boolean;
  /** Candidate company domains, best first. */
  domains: string[];
  /** Domains seen on a fetched page that count only if a typed name matches. */
  otherDomains: string[];
  modelFailed: boolean;
}

export type Outcome =
  | { status: 'needs_text' }
  | { status: 'needs_company'; saved: Saved; company: string | null }
  | { status: 'done'; result: CheckResult };

export interface Run {
  input: string | null;
  saved?: Saved;
  answer?: AnswerCompany;
  signal: AbortSignal;
  progress: (status: CheckStatus) => Promise<unknown>;
}

interface JobSearch {
  match: BoardJob | null;
  onUnlinkedBoard: boolean;
  listRead: boolean;
  openJobs: number | null;
}

interface Site {
  domain: string;
  home: FetchResult | null;
}

const ONLY_URL = /^(?:https?:\/\/|www\.)\S+$/i;
const LOGIN_PATH = /\/(?:login|signin|sign-in|sign_in|authwall|checkpoint|uas)(?:\/|$)/i;
const CAREERS = /career|jobs?\b|join|hiring|vacanc|openings|positions|work[-_ ]?(?:with|at|for)/i;
const MIN_TEXT = 200;
const MAX_BOARDS = 3;

const ok = (page: FetchResult) => page.status >= 200 && page.status < 300;

@Injectable()
export class Pipeline {
  constructor(
    private readonly fetcher: SafeFetcher,
    private readonly facts: CompanyFactsProvider,
    private readonly reader: JobReader,
  ) {}

  async run({ input, saved, answer, signal, progress }: Run): Promise<Outcome> {
    const asked = saved !== undefined;
    if (!saved) {
      await progress('reading');
      if (input === null) throw new Error('post text is gone');
      const read = await this.read(input.trim(), signal);
      if (!read) return { status: 'needs_text' };
      saved = read;
    }

    if (answer && 'skip' in answer) {
      const ruling = pickVerdict({
        skipped: true,
        hasWebsite: false,
        lookups: [],
        domainAgeDays: null,
        jobOnLinkedBoard: false,
        jobOnUnlinkedBoard: false,
        jobListRead: false,
      });
      return { status: 'done', result: this.result(ruling, saved, saved.company) };
    }

    await progress('finding_company');
    const typed = answer ? typedAnswer(answer.company) : { domain: null, name: null };
    const company = saved.company ?? typed.name;
    const { site, lookups } = await this.findSite(saved, typed, signal);

    if (!site) {
      if (!asked) return { status: 'needs_company', saved, company: saved.company };
      const ruling = pickVerdict({
        skipped: false,
        hasWebsite: false,
        lookups,
        domainAgeDays: null,
        jobOnLinkedBoard: false,
        jobOnUnlinkedBoard: false,
        jobListRead: false,
      });
      return { status: 'done', result: this.result(ruling, saved, company) };
    }

    await progress('matching_job');
    const jobs = await this.matchJob(site, saved, signal);

    await progress('fetching_facts');
    const lookup = await this.lookup(() => this.facts.byDomain(site.domain), signal);
    const found: CompanyFacts | null = lookup.status === 'found' ? lookup.facts : null;

    const ruling = pickVerdict({
      skipped: false,
      hasWebsite: true,
      lookups,
      domainAgeDays: null, // the registration date lookup is not built yet
      jobOnLinkedBoard: jobs.match !== null,
      jobOnUnlinkedBoard: jobs.onUnlinkedBoard,
      jobListRead: jobs.listRead,
    });
    const result = this.result(ruling, saved, company);
    result.jobUrl = jobs.match?.url ?? null;
    result.facts = {
      jobOnCompanySite: jobs.match ? true : jobs.listRead ? false : null,
      founded: found?.founded ?? null,
      employees: found?.employees ?? null,
      headOffice: found?.headOffice ?? null,
      websiteSince: null,
      openJobs: jobs.openJobs,
    };
    return { status: 'done', result };
  }

  private result(ruling: Pick<CheckResult, 'verdict' | 'reason'>, saved: Saved, company: string | null): CheckResult {
    return {
      ...ruling,
      jobTitle: saved.title,
      company,
      jobUrl: null,
      facts: {
        jobOnCompanySite: null,
        founded: null,
        employees: null,
        headOffice: null,
        websiteSince: null,
        openJobs: null,
      },
    };
  }

  // Step 1 and 2: the post, then company, title and location.

  /** Null means the person has to paste the text. */
  private async read(input: string, signal: AbortSignal): Promise<Saved | null> {
    const fromUrl = ONLY_URL.test(input);
    let text = input;
    let posting: Posting | null = null;
    let board: BoardRef | null;
    let pageDomain: string | null = null;

    if (fromUrl) {
      const url = /^www\./i.test(input) ? `https://${input}` : input;
      board = parseBoardUrl(url);
      const listed = board?.jobId ? await this.boardPosting(board, signal) : null;
      posting = listed;
      text = '';
      if (!posting?.title || !posting.company) {
        const page = await this.quietFetch(url, signal);
        const readable = page && ok(page) && !LOGIN_PATH.test(new URL(page.url).pathname) ? page : null;
        if (readable) {
          const found = jobPosting(readable.body);
          const body = pageText(readable.body);
          if (!found && body.hasPasswordField && !listed) return null;
          posting = merge(listed, found);
          text = body.text;
          board ??= parseBoardUrl(readable.url);
          pageDomain = companyDomain(readable.url);
        }
        if (!posting?.title && text.length < MIN_TEXT) return null;
      }
    } else {
      const boards = [...input.matchAll(/https?:\/\/[^\s<>"'()[\]]{1,500}/gi)]
        .map((m) => parseBoardUrl(m[0].replace(/[.,;:]+$/, '')))
        .filter((b): b is BoardRef => b !== null);
      board = boards.find((b) => b.jobId) ?? boards[0] ?? null;
      const listed = board?.jobId ? await this.boardPosting(board, signal) : null;
      // A link proves nothing about pasted text: use its title only if the text says the same.
      if (listed && mustAppear(listed.title, input)) posting = listed;
    }

    let title = posting?.title ?? null;
    let company = posting?.company ?? null;
    let location = posting?.location ?? null;
    let modelFailed = false;
    if ((!title || !company) && text) {
      try {
        const extracted = await this.reader.extract(text, signal);
        title ??= extracted.jobTitle;
        company ??= extracted.company;
        location ??= extracted.location;
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        modelFailed = !company;
      }
    }

    const domains: string[] = [];
    const otherDomains: string[] = [];
    const orgDomain = posting?.companyUrl ? companyDomain(posting.companyUrl) : null;
    if (orgDomain) domains.push(orgDomain);
    if (!fromUrl) {
      // Another company's site in the post must not vouch for the one it names.
      for (const domain of domainsInText(input, company)) {
        (!company || resemblesName(domain, company) ? domains : otherDomains).push(domain);
      }
    } else {
      // A fetched page has footers and third parties: trust only domains that carry the company's name.
      for (const domain of [...(pageDomain ? [pageDomain] : []), ...domainsInText(text, company)]) {
        (matchesName(domain, company) ? domains : otherDomains).push(domain);
      }
    }
    return {
      title,
      company,
      location,
      board,
      fromUrl,
      domains: [...new Set(domains)].slice(0, 4),
      otherDomains: [...new Set(otherDomains)].slice(0, 10),
      modelFailed,
    };
  }

  private async boardPosting(board: BoardRef, signal: AbortSignal): Promise<Posting | null> {
    try {
      const job = (await listJobs(this.fetcher, board, signal)).find((j) => j.id === board.jobId);
      if (!job) return null;
      const company = job.company ?? (await boardName(this.fetcher, board, signal).catch(() => null));
      return { title: job.title, company, location: job.location, companyUrl: null };
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  // Step 3: the company's website.

  private async findSite(saved: Saved, typed: { domain: string | null; name: string | null }, signal: AbortSignal) {
    const lookups: Lookup[] = saved.modelFailed ? ['failed'] : [];
    const name = saved.company ?? typed.name;
    const candidates = new Set(
      [typed.domain, ...saved.domains, ...saved.otherDomains.filter((d) => matchesName(d, name))].filter(
        (d): d is string => d !== null,
      ),
    );
    for (const domain of candidates) {
      const visit = await this.visit(domain, signal);
      if (typeof visit !== 'string') return { site: visit, lookups };
      lookups.push(visit);
    }

    const names = new Map(
      [saved.company, typed.name].filter((n): n is string => !!n).map((n) => [normaliseName(n), n]),
    );
    for (const each of names.values()) {
      const byName = this.facts.byName?.bind(this.facts);
      if (!byName) {
        lookups.push('failed');
        continue;
      }
      const reply = await this.lookup(() => byName(each), signal);
      if (reply.status === 'found' && reply.facts.domain) {
        const visit = await this.visit(reply.facts.domain, signal);
        if (typeof visit !== 'string') return { site: visit, lookups };
      }
      lookups.push(reply.status === 'error' ? 'failed' : reply.status);
    }
    return { site: null, lookups };
  }

  /** A site, or how the DNS lookup for it ended. */
  private async visit(domain: string, signal: AbortSignal): Promise<Site | 'not_found' | 'failed'> {
    let resolves = false;
    let failed = false;
    for (const host of [domain, `www.${domain}`]) {
      try {
        return { domain, home: await this.fetcher.fetch(`https://${host}/`, { signal }) };
      } catch (error) {
        signal.throwIfAborted();
        const code = error instanceof FetchError ? error.code : 'dns_error';
        if (code === 'dns_error' || code === 'blocked' || code === 'invalid_url') failed = true;
        else if (code !== 'dns_not_found') resolves = true;
      }
    }
    if (resolves) return { domain, home: null };
    return failed ? 'failed' : 'not_found';
  }

  // Step 4: the job.

  private async matchJob(site: Site, saved: Saved, signal: AbortSignal): Promise<JobSearch> {
    const { boards, siteRead } = await this.linkedBoards(site, signal);
    let allRead = boards.length > 0;
    let unsure = false;
    let openJobs = 0;
    let match: BoardJob | null = null;
    for (const board of boards) {
      const jobs = await this.quietList(board, signal);
      if (!jobs) {
        allRead = false;
        continue;
      }
      openJobs += jobs.length;
      if (match) continue;
      const found = await this.find(jobs, board, saved, signal);
      if (found === 'unknown') unsure = true;
      else match = found;
    }

    let onUnlinkedBoard = false;
    const posted = saved.board;
    // "Not linked" can only be said once the site has been read.
    if (!match && posted && siteRead && !boards.some((b) => sameBoard(b, posted))) {
      const jobs = await this.quietList(posted, signal);
      const found = jobs ? await this.find(jobs, posted, saved, signal) : null;
      onUnlinkedBoard = found !== null && found !== 'unknown';
    }

    return {
      match,
      onUnlinkedBoard,
      listRead: allRead && !unsure && saved.title !== null,
      openJobs: allRead ? openJobs : null,
    };
  }

  private async find(
    jobs: BoardJob[],
    board: BoardRef,
    saved: Saved,
    signal: AbortSignal,
  ): Promise<BoardJob | null | 'unknown'> {
    if (saved.fromUrl && saved.board?.jobId && sameBoard(board, saved.board)) {
      const byId = jobs.find((job) => job.id === saved.board?.jobId);
      if (byId) return byId;
    }
    const title = saved.title;
    if (!title) return null;
    let best: BoardJob | null = null;
    let score = 0;
    for (const job of jobs) {
      const places = [saved.location, job.location].filter((p): p is string => !!p);
      const similarity = titleSimilarity(title, job.title, places);
      if (similarity > score) [best, score] = [job, similarity];
    }
    if (!best || score < MAYBE) return null;
    if (score >= MATCH) return best;
    try {
      return (await this.reader.isSameJob(title, best.title, signal)) ? best : null;
    } catch (error) {
      if (error instanceof LlmError) return 'unknown';
      throw error;
    }
  }

  /** Boards the company's site links to: the homepage plus one careers page on the same domain. */
  private async linkedBoards(site: Site, signal: AbortSignal): Promise<{ boards: BoardRef[]; siteRead: boolean }> {
    const home = site.home;
    if (!home) return { boards: [], siteRead: false };
    const redirected = parseBoardUrl(home.url);
    if (!redirected && !ok(home)) return { boards: [], siteRead: false };

    const links = pageLinks(home.body, home.url);
    const boards = redirected ? [redirected, ...links.boards] : links.boards;
    let siteRead = true;
    const careers = careersLink(links.anchors, companyDomain(home.url) ?? site.domain, home.url);
    if (careers) {
      const page = (await this.robotsAllow(careers, signal)) ? await this.quietFetch(careers, signal) : null;
      const board = page ? parseBoardUrl(page.url) : null;
      if (board) boards.push(board);
      if (page && ok(page)) boards.push(...pageLinks(page.body, page.url).boards);
      else if (!board) siteRead = false;
    }
    const unique = boards.filter((b, i) => boards.findIndex((other) => sameBoard(b, other)) === i);
    return { boards: unique.slice(0, MAX_BOARDS), siteRead };
  }

  private async robotsAllow(target: string, signal: AbortSignal): Promise<boolean> {
    const url = new URL(target);
    const robots = await this.quietFetch(`${url.origin}/robots.txt`, signal);
    if (!robots) return false;
    if (ok(robots)) return robotsAllows(robots.body, url.pathname + url.search);
    return robots.status >= 400 && robots.status < 500;
  }

  private async quietFetch(url: string, signal: AbortSignal): Promise<FetchResult | null> {
    try {
      return await this.fetcher.fetch(url, { signal });
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  private async quietList(board: BoardRef, signal: AbortSignal): Promise<BoardJob[] | null> {
    try {
      return await listJobs(this.fetcher, board, signal);
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  private async lookup(call: () => Promise<LookupResult>, signal: AbortSignal): Promise<LookupResult> {
    try {
      return await abortable(call(), signal);
    } catch {
      signal.throwIfAborted();
      return { status: 'error' };
    }
  }
}

function merge(first: Posting | null, second: Posting | null): Posting | null {
  if (!first || !second) return first ?? second;
  return {
    title: first.title ?? second.title,
    company: first.company ?? second.company,
    location: first.location ?? second.location,
    companyUrl: first.companyUrl ?? second.companyUrl,
  };
}

function careersLink(anchors: Link[], domain: string, home: string): string | null {
  const candidates = anchors.filter((a) => {
    const url = new URL(a.url);
    return (
      /^https?:$/.test(url.protocol) &&
      companyDomain(a.url) === domain &&
      url.href.split('#')[0] !== home &&
      CAREERS.test(`${url.hostname.split('.')[0]} ${url.pathname} ${a.label}`)
    );
  });
  const best = candidates.find((a) => /career|jobs/i.test(a.url)) ?? candidates[0];
  return best?.url ?? null;
}
