# Hiring For Real

Paste a job link or the text of a job post. The app checks whether the company exists and whether the job is really theirs, then gives one of three answers:

| Answer | Meaning |
|---|---|
| Looks real | The job is on the company's own website, or on a job board that site links to. |
| Can't confirm it | Something is missing or couldn't be checked. |
| Likely a fluke | Every lookup finished and none found a company. |

A small language model only reads the post. Plain code picks the answer, and an error never counts against a company. The pasted text is deleted when the check ends and is never logged.

**Status:** the code for launch is written, but it hasn't been tested with the real model, real sites or Docker. "Likely a fluke" needs company name search, which is off until you add a key. [STATUS.md](STATUS.md) lists what works and what's next.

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

   To search for companies by name, get a [Brave Search API](https://brave.com/search/api/) key and add these two lines. Without them, "Likely a fluke" never appears.

   ```
   NAME_SEARCH=brave
   BRAVE_API_KEY=your key
   ```

   Each person gets 5 checks an hour. To test more, add `CHECKS_PER_HOUR=100`.

5. Start the web app, API and worker:

   ```bash
   pnpm dev
   ```

Open http://localhost:3000. If something is wrong, http://localhost:3001/health shows whether Redis and the model are reachable.

## Deploy

The API and worker run on one server with Docker Compose. The web app runs on Vercel.

First, give `API_DOMAIN` a DNS A record pointing at the server. Don't add an AAAA (IPv6) record: Docker would hide IPv6 visitors' addresses, so they would all share one hourly limit.

Server steps, in order. Run them from the repo root.

1. Copy the settings file and fill it in:

   ```bash
   cp infra/.env.example infra/.env
   ```

   Set `API_DOMAIN`, `WEB_ORIGIN` and `LLM_MODEL`. For company name search, set `NAME_SEARCH=brave` and `BRAVE_API_KEY`. Leave the other values empty unless you use them.

2. Start everything:

   ```bash
   docker compose -f infra/compose.yaml up -d --build
   ```

3. Download the model. This can take a while:

   ```bash
   docker compose -f infra/compose.yaml exec ollama ollama pull qwen3.5:2b-q4_K_M
   ```

Vercel project settings:

- Root directory: `apps/web`
- `NEXT_PUBLIC_API_URL`: `https://` followed by your `API_DOMAIN`
- `NEXT_PUBLIC_APP_NAME`: `Hiring For Real`

Check from another computer, not the server, that Redis and Ollama are closed:

```bash
nc -vz YOUR_SERVER_IP 6379
nc -vz YOUR_SERVER_IP 11434
```

Both should fail. Port 443 should connect.

The median check time on the server has not been measured yet.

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
| `infra` | Docker Compose and Caddy setup for the server |
| `fixtures` | Made-up job posts and job board replies for tests |

[SPEC.md](SPEC.md) has the full design.
