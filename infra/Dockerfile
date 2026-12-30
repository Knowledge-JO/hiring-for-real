# One image for the API (dist/main.js) and the worker (dist/worker.js).
# Build context is the repo root: docker build -f infra/Dockerfile .

ARG NODE_VERSION=22-bookworm-slim

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@10.28.0
WORKDIR /repo

# Install from the lockfile using only the package manifests, so this layer
# stays cached until a dependency changes.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contract/package.json packages/contract/
RUN pnpm install --frozen-lockfile

# Build contract first, because api imports its compiled dist.
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/contract packages/contract
COPY apps/api apps/api
RUN pnpm --filter @hiring/contract build \
 && pnpm --filter @hiring/api build
# Copy only the api and its production dependencies into /out.
# --legacy is needed because pnpm 10 refuses a plain deploy without injected workspace packages.
RUN pnpm --filter @hiring/api deploy --prod --legacy /out

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3001
# compose.yaml sets `command: ["node", "dist/worker.js"]` for the worker.
CMD ["node", "dist/main.js"]
