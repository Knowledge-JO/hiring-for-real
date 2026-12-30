import { parse } from 'tldts';

const IGNORED = new Set(
  (
    // job boards and hiring tools
    'linkedin.com indeed.com glassdoor.com ziprecruiter.com monster.com greenhouse.io lever.co ashbyhq.com ' +
    'workable.com smartrecruiters.com myworkdayjobs.com workday.com bamboohr.com breezy.hr recruitee.com ' +
    'jobvite.com icims.com wellfound.com angel.co remoteok.com weworkremotely.com dice.com seek.com.au naukri.com ' +
    'reed.co.uk stepstone.de totaljobs.com otta.com welcometothejungle.com hired.com builtin.com simplyhired.com ' +
    'careerbuilder.com ycombinator.com jobberman.com myjobmag.com hotnigerianjobs.com ngcareers.com ' +
    'jobgurus.com.ng brightermonday.co.ke brightermonday.co.ug pnet.co.za careers24.com ' +
    // social networks, messaging, forms
    'facebook.com fb.com twitter.com x.com instagram.com youtube.com youtu.be tiktok.com t.me telegram.org ' +
    'whatsapp.com wa.me discord.com discord.gg reddit.com medium.com github.com google.com forms.gle ' +
    'calendly.com zoom.us notion.site notion.so typeform.com schema.org w3.org ' +
    // link shorteners
    'bit.ly tinyurl.com t.co goo.gl lnkd.in ow.ly buff.ly rebrand.ly cutt.ly is.gd linktr.ee ' +
    // free email
    'gmail.com googlemail.com yahoo.com outlook.com hotmail.com live.com msn.com icloud.com me.com aol.com ' +
    'proton.me protonmail.com pm.me gmx.com gmx.net gmx.de mail.com yandex.com yandex.ru zoho.com qq.com 163.com'
  ).split(' '),
);

/** The registrable domain of a URL or host, unless it cannot be a company's own site. */
export function companyDomain(value: string): string | null {
  const { domain, domainWithoutSuffix, isIcann, isIp } = parse(value);
  if (!domain || isIp || !isIcann) return null;
  // "google.co.uk" and "yahoo.fr" are not an employer's own site either.
  if (IGNORED.has(domain) || /^(?:yahoo|hotmail|outlook|live|indeed|glassdoor)$/.test(domainWithoutSuffix ?? '')) {
    return null;
  }
  return domain;
}

const SUFFIXES = /\b(?:inc|llc|ltd|limited|gmbh|corp|corporation|co|company|plc|ag|sa|bv|pty)\b/g;

export const normaliseName = (name: string) =>
  name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(SUFFIXES, ' ').replace(/\s+/g, ' ').trim();

export function matchesName(domain: string, name: string | null): boolean {
  if (!name) return false;
  const label = (parse(domain).domainWithoutSuffix ?? '').replace(/-/g, '');
  const compact = normaliseName(name).replace(/ /g, '');
  const full = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return compact.length >= 2 && (label === compact || label === full || domain.replace(/\W/g, '') === full);
}

/** Looser than matchesName: "getacme.com" or "harborline.com" for "Harborline Logistics". */
export function resemblesName(domain: string, name: string): boolean {
  if (matchesName(domain, name)) return true;
  const label = (parse(domain).domainWithoutSuffix ?? '').replace(/-/g, '');
  const words = normaliseName(name).split(' ');
  const compact = words.join('');
  const startsName = words.some((_, i) => words.slice(0, i + 1).join('') === label);
  return Math.min(label.length, compact.length) >= 4 && (startsName || label.includes(compact));
}

const EMAIL = /[a-z0-9._%+-]{1,64}@((?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24})/gi;
const URLS = /\b(?:https?:\/\/|www\.)[^\s<>"'()[\]]{1,500}/gi;
const BARE = /(?<![@\w.-])(?:[a-z0-9-]{1,63}\.){1,4}[a-z]{2,24}(?![\w-])/gi;

/**
 * Company domains written in a post, best first. A bare "acme.com" counts only
 * when it matches the company's name.
 */
export function domainsInText(text: string, company: string | null): string[] {
  const emails = [...text.matchAll(EMAIL)].map((m) => companyDomain(m[1]!));
  const urls = [...text.matchAll(URLS)].map((m) => companyDomain(m[0]));
  const bare = [...text.matchAll(BARE)]
    .map((m) => companyDomain(m[0]))
    .filter((d) => d !== null && matchesName(d, company));
  const all = [...new Set([...emails, ...urls, ...bare])].filter((d): d is string => d !== null);
  return all.sort((a, b) => Number(matchesName(b, company)) - Number(matchesName(a, company)));
}

/** What the person typed: a website, or else a company name. */
export function typedAnswer(value: string): { domain: string | null; name: string | null } {
  const looksLikeSite = !/[\s@]/.test(value) && /\.[a-z]{2,}/i.test(value) && parse(value).isIcann === true;
  if (!looksLikeSite && !/^https?:\/\//i.test(value)) return { domain: null, name: value };
  return { domain: companyDomain(value), name: null };
}
