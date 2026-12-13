# Fyendal

[Play Flesh and Blood online at fyendal.net](https://fyendal.net/).

Fyendal is an open-source, server-authoritative platform for playing and
testing Flesh and Blood decks in the browser. It automates game rules, keeps
hidden information on the server, and supports both player matches and
matchup-aware practice bots.

## Features

- Classic Constructed and Silver Age play.
- Deck imports from public Fabrary URLs or Fabrary export text.
- Bundled, format-legal preconstructed decks for getting started quickly.
- Matchmaking plus public and private rooms with shareable invite links.
- Anonymous spectating, reconnectable games, and room undo history.
- Practice opponents with hero-specific decks and policies.
- Full-information player replays retained for seven days, with local export.

Fyendal is an unofficial, early-stage rules-testing project. It is not
affiliated with or endorsed by Legend Story Studios and should not be used to
adjudicate tournament rules. Refer to the
[official comprehensive rules](https://rules.fabtcg.com/en/cr/) when accuracy
matters.

## Run your own

One container holds everything: the game server, the website and its
database. It needs no settings.

### On Railway

1. On [railway.com](https://railway.com), make a new project from this GitHub
   repository. It builds from the `Dockerfile` by itself.
2. Attach a volume to the service with the mount path `/data`. It keeps your
   accounts and decks between deploys.
3. In the service's networking settings, generate a domain.

Open that address and make an account each. Every push to `main` deploys
again.

### Anywhere with Docker

```sh
docker build -t fyendal .
docker run -d --name fyendal --restart unless-stopped \
  -p 8080:8080 -v fyendal-data:/data fyendal
```

Open <http://localhost:8080>. Any host that runs a Dockerfile and gives it a
disk at `/data` works the same way (Fly.io, Render, a home server).

### Optional settings

- `FABRARY_API_SECRET` — lets you import decks from Fabrary links. Without it,
  paste a deck's export text instead.
- `DATABASE_URL` — use your own Postgres instead of the one built in.
- `DATA_DIR` — where the built-in database keeps its files; defaults to `/data`
  (on Railway, the volume's path).

### Playing

- In every match, both players have an **Admin** button. It changes either
  hero's life, resources and action points, and draws you a card. Each
  change shows in the game log, and a hero set to 0 life loses.
- To add cards of your own, see [docs/custom-cards.md](docs/custom-cards.md).

## Local development

Requirements:

- Node.js 24
- pnpm 10 (the repository pins the exact version through Corepack)
- Docker
- PostgreSQL 16

Install dependencies and start a local database:

```sh
corepack enable
pnpm install

docker run -d --name fyendal-dev-db -p 5432:5432 \
  -e POSTGRES_USER=fyendal \
  -e POSTGRES_PASSWORD=fyendal \
  -e POSTGRES_DB=fyendal \
  postgres:16-alpine
```

Start the server and client development processes:

```sh
pnpm dev
```

Open <http://localhost:5173>. The API and WebSocket server listens on port
`8080`. Create a username/password account to play; spectators may join through
a room link without an account. Fyendal does not collect email addresses or
provide password recovery.

### Local configuration

The development defaults work with the database command above. Override them
through environment variables when needed:

- `DATABASE_URL` — defaults to
  `postgres://fyendal:fyendal@localhost:5432/fyendal`.
- `APP_ORIGIN` — allowed browser origin; defaults to
  `http://localhost:5173` in development, and otherwise to the server's own
  address, which then hosts the client.
- `RULESET_VERSION` — persisted-game compatibility identifier; the development
  server defaults to `development-seed`, others to `self-hosted`.
- `PORT` — API and WebSocket port; defaults to `8080`.
- `TRUSTED_PROXY_HOPS` — trusted rightmost proxy hops; defaults to `0`.
- `AUTH_KDF_CONCURRENCY` — concurrent password scrypt jobs; defaults to `1`.
- `WS_COMPRESSION` — WebSocket compression; defaults to `true`. Outgoing messages
  below 1 KiB stay uncompressed, and clients without compression support still work.
  Set `false` in the server/container environment and restart the gateway to
  disable it. Compression does not change game rules or `RULESET_VERSION`.
- `VITE_API_ORIGIN` — API and WebSocket origin for a client hosted apart from
  the server; a production build otherwise uses the page's own origin, and
  local development uses port `8080`.
- `EMAIL_PROVIDER` — `none` (the production default) or `resend`, for
  password-recovery email.

### Experimental Marvel artwork

Marvel mode is disabled in the client and has no browser storage toggle.
The internal resolver and artwork manifest remain available for offline audits.

The artwork manifest is generated from the English `card.json` in the
[the-fab-cube dataset](https://github.com/the-fab-cube/flesh-and-blood-cards),
with newer-set additions from official Card Vault records kept in
`scripts/data/marvel-art-supplement.json`.
To refresh it and check the selected Fabrary images:

```sh
node scripts/generate-marvel-art.mjs /path/to/card.json
pnpm check:card-images --marvel
```

### Seed data

For local test accounts, run:

```sh
pnpm --filter @fyendal/server seed
```

This creates local `alice`, `bob`, `charlie`, and `diana` accounts with password
`password123`. For a card-specific manual room, use the repository
[`seed-manual-room` skill](.agents/skills/seed-manual-room/SKILL.md). Both seed
commands reject production and nonlocal database connections.

## Commands

```sh
pnpm dev                       # run the server and client
pnpm test                      # run all workspace tests
pnpm typecheck                 # run all TypeScript checks
pnpm lint                      # lint the repository
pnpm check:rules-limitations   # validate tracked rules gaps
pnpm check:card-images         # validate card image availability
pnpm release:check             # run the complete release-quality gate
```

## Project structure

- `apps/client` — React, Vite, and Zustand browser client.
- `apps/server` — Postgres-backed HTTP and WebSocket gateway.
- `packages/bot` — practice-opponent registry, policies, planners, and
  evaluation tests.
- `packages/cards` — card data, functional scripts, preconstructed decks, and
  scenario tests.
- `packages/engine` — deterministic, card-agnostic rules engine; see
  [packages/engine/DESIGN.md](packages/engine/DESIGN.md).
- `packages/protocol` — exhaustive runtime decoders for WebSocket messages,
  HTTP responses, game views, and replay files.
- `packages/shared` — stable data contracts and protocol error codes.

The engine is deterministic and performs no I/O. Games change only through
validated player intents, and randomness comes from persisted seeded state.
Card behavior lives outside the engine in functional scripts that can mutate
state only through the script context API.

## Card coverage and known limitations

Deck imports are validated against the implemented card pool. A card must have
a functional script or a verified vanilla entry before it can be used. This
means a deck can be legal in the physical game while still being unsupported
by Fyendal.

Known rules gaps are executable expected-failure scenarios registered in
[`docs/rules-limitations.json`](docs/rules-limitations.json). Card text and
stats come from the
[the-fab-cube/flesh-and-blood-cards](https://github.com/the-fab-cube/flesh-and-blood-cards)
dataset; card images are loaded from Fabrary.

To add cards of your own, see [docs/custom-cards.md](docs/custom-cards.md).

## Replay privacy

Completed replays contain full-information frames, including both players'
hidden zones. Server-held replays are available only to the two signed-in
participants and expire after seven days. Exported replay files remain on the
player's device and should be shared with care.

## License

Fyendal's original source code is licensed under the GNU General Public License
v3.0 only. See [LICENSE](LICENSE).

Third-party card data, fonts, trademarks, artwork, icons, and other licensed
assets remain subject to their respective owners' terms and are not relicensed
under the GPL merely by being included in this repository.
