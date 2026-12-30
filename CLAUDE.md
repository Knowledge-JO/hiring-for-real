# Job checker

The full spec is in SPEC.md. Read only the sections your task needs.

## Commands
- One package: `pnpm turbo run typecheck --filter=@hiring/api --output-logs=errors-only`
- Tasks: `build`, `dev`, `lint`, `typecheck`, `test`. Packages: `@hiring/web`, `@hiring/api`, `@hiring/contract`.
- The end-to-end test needs Redis: `service redis-server start`

## Who owns what
| Folder | Owner |
|---|---|
| root files, `packages/contract` | main session |
| `apps/api` (not `test`) | `api` |
| `apps/web` | `web` |
| `fixtures`, `apps/api/test` | `checks` |
| `infra`, `README.md` | `launch` |

Edit only what you own. Only the main session installs packages, commits, changes the contract and starts agents.

## Rules
- `null` means "we don't know". Never guess a value.
- An error or missing fact never leads to `fluke`.
- Never log or keep pasted text. Never weaken safe fetching.

## Cost rules
- At most 4 agents besides the main session. Agents never start other agents.
- Only the main session runs on Opus. It doesn't write feature code that an agent can write.
- Give agents file paths and SPEC section numbers, not pasted content.
- Run commands for the changed package only, with errors-only output.
- Run tests at the end of a task, not after each edit. Don't rerun a passing test.
- After two failed attempts at the same problem, stop and write it in STATUS.md.
- Add no extra docs, comments, abstractions, coverage targets, Storybook or CI.
- Commit after each step.
