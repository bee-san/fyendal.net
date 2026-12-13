# ---------- build stage: install workspace deps, build the production server ----------
FROM node:24-slim@sha256:cb4e8f7c443347358b7875e717c29e27bf9befc8f5a26cf18af3c3dec80e58c5 AS build
WORKDIR /app
RUN corepack enable

# package manifests first for dependency-layer caching
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/protocol/package.json packages/protocol/
COPY packages/engine/package.json packages/engine/
COPY packages/cards/package.json packages/cards/
COPY packages/bot/package.json packages/bot/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter @fyendal/server...

COPY packages packages
COPY apps/server apps/server
COPY scripts/generate-bot-runtime.mjs scripts/generate-bot-runtime.mjs
# Workspace packages export their TypeScript sources, so the server's tsc and
# esbuild steps already traverse the package graph it uses. Building every
# workspace here only recompiles that graph and unnecessarily builds the client.
RUN pnpm --filter @fyendal/server build

# ---------- deploy stage: standalone prod-only server (workspace deps inlined) ----------
FROM build AS deploy
# --legacy: workspace doesn't set inject-workspace-packages
RUN pnpm deploy --legacy --filter @fyendal/server --prod /prod/server

# ---------- client stage: build the static browser client ----------
FROM node:24-slim@sha256:cb4e8f7c443347358b7875e717c29e27bf9befc8f5a26cf18af3c3dec80e58c5 AS client
WORKDIR /app
RUN corepack enable

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/protocol/package.json packages/protocol/
COPY packages/engine/package.json packages/engine/
COPY packages/cards/package.json packages/cards/
COPY packages/bot/package.json packages/bot/
COPY apps/client/package.json apps/client/
RUN pnpm install --frozen-lockfile --filter @fyendal/client...

COPY packages packages
COPY apps/client apps/client
COPY apps/assets apps/assets
COPY scripts/generate-bot-runtime.mjs scripts/generate-bot-runtime.mjs
# Empty: the client calls the server that hosts it.
ARG VITE_API_ORIGIN=
RUN pnpm --filter @fyendal/client build

# ---------- runtime stage: the server, the client it hosts, and Postgres ----------
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS runtime
# Postgres runs here only when DATABASE_URL is unset (scripts/docker-entrypoint.sh).
# Alpine packages it without LLVM, a third the size of Debian's.
RUN apk add --no-cache postgresql17 su-exec
ENV PG_BIN=/usr/libexec/postgresql17
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deploy --chown=node:node /prod/server ./
COPY --from=client --chown=node:node /app/apps/client/dist ./public
COPY scripts/docker-entrypoint.sh /usr/local/bin/fyendal-start
# Starts as root to take ownership of the data volume, then runs as node.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT??8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["fyendal-start"]
