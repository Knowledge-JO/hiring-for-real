# Status: day 2 code

All the code planned for day 2 is written, except the optional OpenAI client. Your test posts, the deploy and the phone test are left.

## Done
- Day 1: the queue, all eight screens, job match for Greenhouse, Lever and Ashby, verdict rules and safe fetching.
- Careers page scan for companies that don't use those three boards.
- Website age, from public domain records (RDAP).
- Company facts from Abstract API, off by default.
- Company search by name, with Brave Search and the GLEIF company register. Off until `NAME_SEARCH=brave` and a key are set.
- Limits: 5 checks an hour per person and 30 waiting.
- Docker Compose, Caddy and deploy steps.

## Not tested
- A running Ollama, real job boards, real company websites, RDAP, Abstract API, Brave Search and GLEIF. Their replies are checked only against made-up examples.
- Docker: the Compose file passes its syntax check, but the image has never been built and Caddy has never run.

## Broken or limited
- `fluke` appears only with company name search on. Without it, a made-up company gets `unsure`.
- The careers scan is strict, to avoid a false `real`. Unusual job titles, pages built in the browser and other hiring tools give `COULD_NOT_READ_JOBS`.
- A careers category page named like a job, such as "Software Engineer", could still match a job of that name.
- Job lists over the 2 MB fetch limit count as unreadable.
- Abstract's exact field names are unconfirmed. Anything unrecognised shows as "Unknown".
- The queue count holds for one API process. Don't run several.

## Next
1. You: check one real Greenhouse, Lever or Ashby link on your laptop.
2. You: collect 20 real posts in `fixtures/real` with the expected answers, without personal details. Run them, then fix the wrong answers.
3. You: get a Brave Search API key, check its price and terms, and turn on `NAME_SEARCH`. Then try one made-up company and a few small real ones.
4. You: before setting `FACTS_PROVIDER=abstract`, check that Abstract's terms allow keeping results for 30 days. The free tier is 100 requests, 1 a second.
5. You: deploy with the steps in README.md, test on a phone, and add the median check time to README.md.

## Run it
See README.md.

To see every screen without the API, run this and add `?fake=` with a status, verdict, reason code, `needs_company_named`, `429` or `503`:

```bash
NEXT_PUBLIC_FAKE_API=1 pnpm --filter @hiring/web exec next dev
```

## Decisions
- `CheckState` has one field the spec lacks, `company`. Screen 3 needs it to choose its label.
- If a post names a company, a domain in the post counts only if it resembles that name. Otherwise a post for one company that mentions another could be called `real`. When none fits, the person is asked.
- For rules 2 to 4, a "lookup" is a name search or the DNS check of a candidate domain. Only a domain that doesn't exist counts as "found nothing".
- Titles with a swapped word or a different level always go to the model, even above 0.85.
- Pasted text has its own Redis key, deleted when the job ends, with a one-hour expiry as a backstop.
- TypeScript is 5.9, because the lint tools don't support 7 yet.
- A post that names no company always asks for one, even if it has links, because a link could be to a job board.
- An answer to "Which company is this?" needs room in the queue, but doesn't count towards the hourly limit.
- IPv6 visitors are counted by /64 network. The server should have no IPv6 DNS record (see README.md).
- Redis on the server saves nothing to disk, so pasted text never reaches it. A Redis restart loses checks in progress.
- `fluke` needs both Brave and GLEIF to finish and find nothing like the name. A mention, a likely typo or an error gives `unsure`. GLEIF never runs alone, because it misses most small companies.
- Brave and GLEIF receive the company name, never the post. Their replies are not stored, only whether each search found something.
- The OpenAI client was left out. It is first on the spec's cut list.
