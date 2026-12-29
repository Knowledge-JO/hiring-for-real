# Status: end of day 1

A pasted link or text goes through the queue and comes back with a verdict on the page.

## Done
- Monorepo, shared contract, API, worker, SSE with polling fallback, and all eight screens.
- Job match for Greenhouse, Lever and Ashby, the verdict rules, safe fetching, `OllamaClient` and `FakeLlmClient`.
- Unit tests, plus one end-to-end test covering real, unsure, fluke and no company.
- Main reviewed safe fetching, the verdict rules and the handling of pasted text.

## Not tested
- A running Ollama, real job boards and real company websites. The build environment has no model and blocks most sites.

## Broken or limited
- `fluke` can't happen outside tests yet. It needs a company lookup by name, and `NullProvider` has none.
- A Greenhouse, Lever or Ashby link often ends in "We couldn't find its website", because boards rarely give the company's domain. Type the website to continue.
- A company whose careers page is not on one of those three boards gets `COULD_NOT_READ_JOBS`.
- Job lists over the 2 MB fetch limit count as unreadable. Large Greenhouse and Ashby boards can hit this.
- There are no hourly or queue limits yet, so don't put it online.

## Next: day 2
Careers page scan, company facts, website age, limits and cache, Docker and Caddy, and the 20 real posts.

## Run it on a laptop
Needs Node 22.19 or later (22.x), pnpm 10, Redis and Ollama, with Redis on 6379 and Ollama on 11434.

```bash
ollama pull qwen3.5:2b-q4_K_M
```
```bash
docker run --rm -d --name checker-redis -p 127.0.0.1:6379:6379 redis:7 redis-server --maxmemory-policy noeviction
```
```bash
pnpm install
```
```bash
cat > apps/api/.env <<'EOF'
WEB_ORIGIN=http://localhost:3000
REDIS_URL=redis://localhost:6379
LLM_PROVIDER=ollama
LLM_BASE_URL=http://localhost:11434
LLM_MODEL=qwen3.5:2b-q4_K_M
FACTS_PROVIDER=null
EOF
```
```bash
pnpm dev
```

Open http://localhost:3000. http://localhost:3001/health should say `true` for both Redis and the model.
Use `LLM_PROVIDER=fake` to run without Ollama.

To see every screen without the API, run this and add `?fake=` with a status, verdict, reason code, `needs_company_named`, `429` or `503`:

```bash
NEXT_PUBLIC_FAKE_API=1 pnpm --filter @hiring/web exec next dev
```

All checks (the end-to-end test needs Redis, and clears its database 15):

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Decisions
- `CheckState` has one field the spec lacks, `company`. Screen 3 needs it to choose its label.
- If a post names a company, a domain in the post counts only if it resembles that name. Otherwise a post for one company that mentions another could be called `real`. When none fits, the person is asked.
- On day 1 the worker reads the homepage and at most one careers page, only to find a job board link.
- For rules 2 to 4, a "lookup" is a name search or the DNS check of a candidate domain. Only a domain that doesn't exist counts as "found nothing".
- Titles with a swapped word or a different level always go to the model, even above 0.85.
- Pasted text has its own Redis key, deleted when the job ends, with a one-hour expiry as a backstop.
- TypeScript is 5.9, because the lint tools don't support 7 yet.
- The new agent files weren't loaded mid-session, so general agents ran with the same instructions and models. Their tool and turn limits were requested, not enforced.
