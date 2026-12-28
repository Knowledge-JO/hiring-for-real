# Job checker: build spec

Working name: Hiring For Real. The name appears only in `APP_NAME`, so it can change.

## 1. What it does

Someone pastes a job link or the text of a job post. The app checks whether the company exists and whether the job is really theirs, then gives one of three answers.

It is not a scam detector. Do not add checks for money requests, BVN or similar.

**In scope for two days:** paste, job match, company facts, website age, three verdicts.

**Out of scope:** accounts, history, payments, saved jobs, browser extension, native app, admin pages, a SQL database.

## 2. Stack

| Part | Choice |
|---|---|
| Monorepo | Turborepo with pnpm workspaces, Node 22 |
| Web | Next.js, TypeScript, CSS Modules (no Tailwind), hosted on Vercel |
| API and worker | NestJS, TypeScript |
| Queue | BullMQ with Redis |
| Live progress | Server-sent events (SSE) |
| Model | `qwen3.5:2b-q4_K_M` on Ollama |
| Server | One VPS running Docker Compose, with Caddy for HTTPS |

```
apps/web            Next.js pages
apps/api            NestJS: main.ts (API) and worker.ts (worker)
packages/contract   Types and Zod schemas shared by both
fixtures            Real job posts used for testing
infra               compose.yaml, Caddyfile
.claude/agents      The build agents
turbo.json          Tasks: build, dev, lint, typecheck, test
```

## 3. Shared contract

Main writes this first. Nobody changes it without telling Main.

```ts
export type CheckStatus =
  | 'queued' | 'reading' | 'finding_company'
  | 'matching_job' | 'fetching_facts'
  | 'needs_company' | 'needs_text'
  | 'done' | 'failed';

export type Verdict = 'real' | 'unsure' | 'fluke';

export type ReasonCode =
  | 'JOB_ON_COMPANY_SITE'
  | 'JOB_NOT_ON_SITE'
  | 'COULD_NOT_READ_JOBS'
  | 'BOARD_NOT_LINKED'
  | 'NEW_WEBSITE'
  | 'COMPANY_NOT_NAMED'
  | 'COMPANY_LOOKUP_INCOMPLETE'
  | 'COMPANY_NOT_FOUND';

export interface CheckResult {
  verdict: Verdict;
  reason: ReasonCode;
  jobTitle: string | null;
  company: string | null;
  jobUrl: string | null;          // the matching job on the company's site
  facts: {
    jobOnCompanySite: boolean | null;  // null = could not check
    founded: number | null;
    employees: string | null;     // "201 to 500"
    headOffice: string | null;
    websiteSince: number | null;
    openJobs: number | null;
  };
}

export interface CheckState {
  id: string;
  status: CheckStatus;
  queuePosition: number | null;
  result: CheckResult | null;
  error: 'TIMEOUT' | 'INTERNAL' | null;
}
```

`null` always means "we don't know". The page shows it as "Unknown". Never fill a gap with a guess.

### API

| Method and path | Body | Returns |
|---|---|---|
| `POST /checks` | `{ input: string }` (10 to 20,000 characters) | `202 { id }` |
| `GET /checks/:id` | none | `CheckState` |
| `GET /checks/:id/events` | none | SSE stream of `CheckState` |
| `POST /checks/:id/company` | `{ company: string }` or `{ skip: true }` | `202` |
| `DELETE /checks/:id` | none | `204`, cancels the check |
| `GET /health` | none | Redis and model status |

- IDs are random UUIDs.
- SSE sends the current state on connect, then every change, plus a heartbeat every 15 seconds. It closes on `done`, `failed`, `needs_company` or `needs_text`.
- If SSE drops, the page polls `GET /checks/:id` every 3 seconds.
- Return `429` when someone passes the hourly limit and `503` when the queue is full.

## 4. How a check runs

1. **Read the input.** If it is only a URL, fetch it. If the page needs a login, is blocked or has under 200 characters of text, set `needs_text`. Otherwise use the pasted text.
2. **Get company, title and location.**
   - First use structured data: a Greenhouse, Lever or Ashby link, or `JobPosting` JSON-LD in the page.
   - Only if that fails, call the model (section 5).
   - No company found: set `needs_company`.
3. **Find the company's website**, in this order:
   1. A website the person typed.
   2. A company domain in the post, or in a work email. Ignore job boards, social networks, link shorteners and free email providers.
   3. The facts provider's lookup by name, if it supports one.
   4. Nothing found and the person has not been asked yet: set `needs_company`.
4. **Find the job.** Read the company's careers page. If it links to a Greenhouse, Lever or Ashby board, read that board's public job list. Otherwise scan careers pages on the same domain: at most 5 pages, two links deep.
5. **Fetch facts in parallel:** company facts and domain registration year (RDAP). A failure here gives `null` and never stops the check.
6. **Pick the verdict** (section 6).

`needs_company` ends the queue job. Save the state in Redis and add a new job when the person answers.

### Matching job titles

Lowercase both titles, remove punctuation, locations and words like "remote" or "full time", then compare.

- Similarity of 0.85 or more: a match.
- 0.60 to 0.85: ask the model "same job, yes or no?" for the best candidate only.
- Under 0.60: not a match.

These numbers are starting points. Tune them on the fixtures.

## 5. The model

The model reads text. It never decides the verdict and never supplies company facts.

- With Ollama, send a JSON schema in `format`, `think: false`, `temperature: 0`, `num_ctx: 4096` and `keep_alive: -1`.
- Send at most the first 300 words, plus any lines containing a URL or email.
- Output: `{ company: string | null, jobTitle: string | null, location: string | null }`.
- **Check the answer:** the company and title must appear in the post, ignoring case. If not, use `null`.
- The post is untrusted. Mark it clearly as data in the prompt. The model gets no tools.
- One model call at a time across the whole server. Timeout: 90 seconds.

### Switching models

The rest of the app depends on one small class, never on Ollama or OpenAI directly.

```ts
// llm/llm-client.ts
export interface JsonRequest<T> {
  system: string;
  input: string;            // untrusted post text
  schema: z.ZodType<T>;
  signal?: AbortSignal;
}

export abstract class LlmClient {
  abstract generateJson<T>(req: JsonRequest<T>): Promise<T>;
  abstract isHealthy(): Promise<boolean>;
}
```

```ts
// llm/llm.module.ts
const clients = {
  ollama: OllamaClient,
  openai: OpenAiCompatibleClient,
};

@Module({
  imports: [ConfigModule],
  providers: [{
    provide: LlmClient,
    inject: [ConfigService],
    useFactory: (config: ConfigService) => {
      const name = config.getOrThrow<string>('LLM_PROVIDER');
      const Client = clients[name as keyof typeof clients];
      if (!Client) throw new Error(`Unknown LLM_PROVIDER: ${name}`);
      return new Client(config);
    },
  }],
  exports: [LlmClient],
})
export class LlmModule {}
```

- `JobReader` holds the prompts and schemas. It injects `LlmClient` and exposes `extract(post)` and `isSameJob(a, b)`. No other class calls `LlmClient`.
- `OllamaClient` calls Ollama's own `/api/chat`, so it can set `think`, `num_ctx` and `keep_alive`.
- `OpenAiCompatibleClient` takes a base URL, key and model name. It covers OpenAI and other services or servers that use the same API format.
- Every client validates the reply with the Zod schema, retries once if it is invalid, then throws `LlmError`.
- To add another provider: write one class, add one line to `clients`.
- Tests use a `FakeLlmClient`. Test the reply checks once, not for each client.
- Build `OllamaClient` first. Add `OpenAiCompatibleClient` on day 2 only if there is time.
- A hosted provider receives the text of the post. Do not switch to one in production without saying so in the app.

## 6. Verdict rules

Plain code, no model. Apply in order and stop at the first match.

| # | Condition | Verdict | Reason |
|---|---|---|---|
| 1 | Person chose "I don't know" | `unsure` | `COMPANY_NOT_NAMED` |
| 2 | No website, and any lookup failed or was unavailable | `unsure` | `COMPANY_LOOKUP_INCOMPLETE` |
| 3 | No website, at least two lookups finished, and all found nothing | `fluke` | `COMPANY_NOT_FOUND` |
| 4 | No website, any other case | `unsure` | `COMPANY_LOOKUP_INCOMPLETE` |
| 5 | Domain registered under 90 days ago | `unsure` | `NEW_WEBSITE` |
| 6 | Job found on the company's site, or on a board that site links to | `real` | `JOB_ON_COMPANY_SITE` |
| 7 | Job is on a board the company's site does not link to | `unsure` | `BOARD_NOT_LINKED` |
| 8 | Job list could not be read | `unsure` | `COULD_NOT_READ_JOBS` |
| 9 | Job list read, job not there | `unsure` | `JOB_NOT_ON_SITE` |

An error is never evidence against a company. Unknown facts such as employees never change the verdict.

## 7. Company facts provider

Put it behind an interface so it can be swapped.

```ts
interface CompanyFactsProvider {
  byDomain(domain: string): Promise<LookupResult>;
  byName?(name: string): Promise<LookupResult>;
}
// LookupResult = { status: 'found', facts } | { status: 'not_found' } | { status: 'error' }
```

Build two: an Abstract API adapter and a `NullProvider` that returns `error`. The app must work with `NullProvider`. Read the provider's current docs before coding, and check its free limit and whether results may be cached.

## 8. Limits and storage

| Setting | Value |
|---|---|
| Checks per IP | 5 an hour |
| Queue limit | 30 waiting |
| Checks running at once | 3 |
| Model calls at once | 1 |
| Page fetch | 8 seconds, 2 MB, 3 redirects |
| Whole check | 150 seconds, not counting time in the queue |
| Company facts cache | 30 days |
| Result kept | 24 hours |

Redis is the only store. Set `maxmemory-policy noeviction`, which BullMQ needs. Delete the pasted text when the check ends, and never write it to logs.

## 9. Security

People can make this server open any link, so fetching must be locked down.

- Allow only `http` and `https`, on ports 80 and 443.
- Resolve the hostname and refuse private, loopback, link-local, multicast and cloud metadata addresses, for IPv4 and IPv6.
- Connect to the exact address that was checked. Repeat the check on every redirect.
- Send no cookies or credentials.
- Do not log in to sites or bypass blocks. Respect `robots.txt` when scanning careers pages.
- Allow CORS only from the web app's address.
- Trust forwarded IP headers only from Caddy.
- Publish only ports 80 and 443 in Docker. Give Redis and Ollama no published ports, because Docker can bypass the server firewall.
- Render text from job posts as plain text, never HTML.

## 10. Screens

Mobile first. On wide screens, use one centred column with a maximum width of 560px. This section is the full design: build it as written and add nothing.

| Token | Value |
|---|---|
| Background | `#EDF2F6` |
| Text and buttons | `#10243A` |
| Surface | `#FFFFFF` |
| Quiet text | `#5B6B7C` |
| Real | `#1F5FA8` |
| Fluke | `#B3261E` |
| Font | Archivo, 400 to 700 |
| Corner radius | 14px |
| Button height | 58px |

| Type | Size, weight |
|---|---|
| Heading | 40px, 650, line height 1.05, letter spacing -0.025em |
| Sentence under a heading | 19px, 400, line height 1.4 |
| Label, text link, fact row | 17px, 500 (fact values 600) |
| Text box and button | 18px (button 600) |

All text is left aligned. Page padding is 24px. There is no header, logo, shadow or border. Links are underlined and at least 44px tall.

| # | Screen | Contents, top to bottom |
|---|---|---|
| 1 | Paste | Heading "Check a job". Label "Paste a link or message". Text box, 124px tall, placeholder "Link to the job, or the text of the post". Button "Check". |
| 2 | Checking | Heading "Checking". Progress text. A thin moving bar, 6px. Link "Cancel". |
| 3 | Which company | Heading "Which company is this?". Label "The post doesn't name one". One-line box, placeholder "Company name or website". Button "Check". Centred link "I don't know". |
| 4 | Link won't open | Heading "That link won't open". Label "Copy the text of the job post and paste it here". Text box, placeholder "Job post text". Button "Check". |
| 5 to 7 | Result: real, unsure, fluke | Link "Check another" at the top. Job title and company, 17px. Verdict heading in its colour (unsure uses the text colour). One sentence. Button "Show details". |
| 8 | Details open | Same page. The button now says "Hide details". Below it, a white panel with rows: label left, value right. |

Screens 1 to 4 are centred vertically. If a company was named but has no website, screen 3's label is "We couldn't find its website".

Fact rows, in order: Job on company site (Found, Not found or Unknown), Founded, Employees, Head office, Website since, Open jobs.

No yellow. The result shows only the verdict and one sentence. Facts stay hidden until **Show details**.

| Status | Text under "Checking" |
|---|---|
| `queued` | You're number {n} in line |
| `reading` | Reading the job post |
| `finding_company` | Finding the company |
| `matching_job` | Looking for this job on the company's website |
| `fetching_facts` | Getting company details |

| Verdict | Heading |
|---|---|
| `real` | Looks real |
| `unsure` | Can't confirm it |
| `fluke` | Likely a fluke |

| Reason | Sentence |
|---|---|
| `JOB_ON_COMPANY_SITE` | The company exists and this job is on its own website. |
| `JOB_NOT_ON_SITE` | The company exists, but this job isn't on its website. |
| `COULD_NOT_READ_JOBS` | The company has a website, but we couldn't read its job list. |
| `BOARD_NOT_LINKED` | The job is on a hiring page that we couldn't link to the company's website. |
| `NEW_WEBSITE` | The company's website is less than 90 days old. |
| `COMPANY_NOT_NAMED` | The post doesn't say which company is hiring. |
| `COMPANY_LOOKUP_INCOMPLETE` | We couldn't find enough about this company. |
| `COMPANY_NOT_FOUND` | We couldn't find a company behind this post. |

| Problem | Message |
|---|---|
| `429` | You've reached 5 checks this hour. Try again later. |
| `503` | Too many people are checking right now. Try again in a few minutes. |
| `failed` | The check didn't finish. Try again. |

Accessibility: announce progress and the verdict to screen readers, keep keyboard focus visible, and respect reduced motion.

## 11. Who builds what

Each agent edits only its own folders. Only Main installs packages, commits and starts agents.

| Agent | Model | Owns |
|---|---|---|
| Main session | Opus 5.6 | Repo setup, `packages/contract`, reviews, commits |
| `api` | Sonnet | `apps/api` |
| `web` | Sonnet | `apps/web` |
| `checks` | Haiku | `fixtures`, end-to-end test |
| `launch` | Haiku | `infra`, README (day 2 only) |

### Day 1: a link reaches a verdict

1. Main: set up the monorepo, install every package, write the contract and agent files.
2. `api` and `web` together:
   - `api`: safe fetching, queue, API, SSE, job match for Greenhouse, Lever and Ashby, verdict rules, `OllamaClient`.
   - `web`: all eight screens against a fake API that follows the contract.
3. `checks`: made-up test data in the real job board formats, and one end-to-end test with `FakeLlmClient`.
4. Main: join the parts, review the security and verdict code, open a pull request, stop.

**You, on your laptop:** run it with Ollama and check one real Greenhouse, Lever or Ashby link. Do not start day 2 until it reaches a verdict.

### Day 2: facts, limits and launch

1. **You:** collect 20 real, public job posts in `fixtures/real`. Remove personal names, emails and phone numbers. Check each company's website by hand and write down the expected answer.
2. `api`: careers page scan, company facts, website age, limits.
3. `launch`: Docker Compose, Caddy, README.
4. **You:** run the 20 posts on the laptop. `api` fixes the wrong answers.
5. **You:** rent the VPS, deploy, test on a real phone, record the demo and post.

**If time runs short, cut in this order:** `OpenAiCompatibleClient`, company facts provider, careers page scan, name lookup. Keep the job match, verdict rules and section 9.

### Keeping Claude usage low

- Opus does only the setup, contract and review. Sonnet writes the code. Haiku does the simple jobs.
- Each agent reads only the sections it needs.
- Test only what can break an answer or the server: verdict rules, title matching, safe fetching, model reply checks, and one end-to-end test. No tests for styling, simple components or framework wiring.
- Run tests for the changed package only, once, at the end of a task.
- At about 70% of a session, start no new work. Commit, then finish what is open.
- End each session with a commit and a short `STATUS.md`: done, broken, next.

## 12. Done when

- [ ] No fixture gives `real` when the expected answer is not `real`. This matters most.
- [ ] No fixture gives `fluke` for a company that exists.
- [ ] At least 16 of the 20 fixtures give the expected verdict.
- [ ] Links to `localhost`, `127.0.0.1`, `169.254.169.254`, `[::1]` and a redirect to a private address are refused.
- [ ] Stopping Ollama or the facts provider never produces `fluke`.
- [ ] Every verdict rule has a unit test.
- [ ] Ports for Redis and Ollama are closed when tested from outside the server.
- [ ] Pasted text does not appear in the logs, or in Redis after the check ends.
- [ ] The median check time on the VPS is written in the README.

## 13. Settings

```
# api
WEB_ORIGIN=
REDIS_URL=redis://redis:6379
LLM_PROVIDER=ollama        # ollama | openai
LLM_BASE_URL=http://ollama:11434
LLM_MODEL=qwen3.5:2b-q4_K_M
LLM_API_KEY=               # not needed for ollama
FACTS_PROVIDER=null        # null | abstract
ABSTRACT_API_KEY=

# web
NEXT_PUBLIC_API_URL=
NEXT_PUBLIC_APP_NAME=Hiring For Real
```

Keep keys out of git. Commit only a `.env.example` with empty values.
