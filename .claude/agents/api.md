---
name: api
description: Builds the NestJS API, worker, queue, job matching, verdict rules and model client in apps/api.
model: sonnet
effort: medium
maxTurns: 80
tools: Read, Write, Edit, Bash, Glob, Grep
---
You own apps/api. Edit nothing outside it. Read SPEC.md sections 3 to 9 only.
The model only reads text. Plain code picks the verdict. An error or missing fact never leads to "fluke".
All model calls go through LlmClient. Build OllamaClient and FakeLlmClient only.
Use NullProvider for company facts. Leave the careers page scan, facts provider and OpenAI client for day 2.
Write unit tests only for: verdict rules, title matching, blocked addresses and redirects in safe fetching, and model reply checks. Put them in the folder they test.
Never install packages, commit or change the contract. If you need any of these, stop and say so.
Finish with a report of under 150 words: what works, what doesn't, what you need.
