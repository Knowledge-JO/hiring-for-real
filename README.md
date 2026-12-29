# Hiring For Real

Paste a job link or the text of a job post. The app checks whether the company exists and whether the job is really theirs, then gives one of three answers:

| Answer | Meaning |
|---|---|
| Looks real | The job is on the company's own website, or on a job board that site links to. |
| Can't confirm it | Something is missing or couldn't be checked. |
| Likely a fluke | Every lookup finished and none found a company. |

A small language model only reads the post. Plain code picks the answer, and an error never counts against a company. The pasted text is deleted when the check ends and is never logged.

**Status:** day 1 of the build is done. It runs on a laptop but isn't ready to go online: it has no rate limits yet, and "Likely a fluke" can't appear until company lookup is added. [STATUS.md](STATUS.md) lists what works and what's next.

## Run it

You need Node 22.19 or later (22.x), pnpm 10, Docker and [Ollama](https://ollama.com), with Ollama running.

1. Download the model:

   ```bash
   ollama pull qwen3.5:2b-q4_K_M
   ```

2. Start Redis:

   ```bash
   docker run --rm -d --name checker-redis -p 127.0.0.1:6379:6379 redis:7 redis-server --maxmemory-policy noeviction
   ```

3. Install the packages:

   ```bash
   pnpm install
   ```

4. Create `apps/api/.env`:

   ```
   WEB_ORIGIN=http://localhost:3000
   REDIS_URL=redis://localhost:6379
   LLM_PROVIDER=ollama
   LLM_BASE_URL=http://localhost:11434
   LLM_MODEL=qwen3.5:2b-q4_K_M
   FACTS_PROVIDER=null
   ```

   To run without Ollama, set `LLM_PROVIDER=fake`.

5. Start the web app, API and worker:

   ```bash
   pnpm dev
   ```

Open http://localhost:3000. If something is wrong, http://localhost:3001/health shows whether Redis and the model are reachable.

## Check the code

The end-to-end test needs Redis, and clears its database 15.

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Layout

| Folder | Contents |
|---|---|
| `apps/web` | Next.js pages |
| `apps/api` | NestJS API (`main.ts`) and worker (`worker.ts`) |
| `packages/contract` | Types and Zod schemas shared by both |
| `fixtures` | Made-up job posts and job board replies for tests |

[SPEC.md](SPEC.md) has the full design.
