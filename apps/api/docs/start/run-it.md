---
title: Run it
summary: Install, run the API with nothing else running, call it with a token, run it behind Kong, and build and run the image production runs.
sidebar:
  order: 20
---

The repository is a pnpm monorepo:

```
packages/core   @catalogue/core   the domain: rules, Postgres stores (Drizzle), auth, telemetry setup
apps/api       @catalogue/api   Express 5 + express-zod-api: HTTP in, core call, JSON out
apps/cli       @catalogue/cli   argv in, core call, JSON on stdout
apps/web       @catalogue/web   TanStack Start server functions call the core in-process
gateway/                        Kong in front of the API: TLS, rate limits, request ids
```

It needs Node 24 and pnpm. Docker only for the gateway and the production image.

## The API, with nothing else running

```sh
pnpm install
pnpm check                          # format, lint, typecheck, every test
cd apps/api
pnpm dev:memory                     # :3001 on PGlite (Postgres compiled to WASM), migrated and seeded
```

The tests and `pnpm dev:memory` run PGlite inside the process, so there is no database to
install. Choose the data with a named scenario and a seed:

```sh
pnpm dev:memory -- --scenario training-provider --seed 42
pnpm --filter @catalogue/core seed --list    # the named scenarios
```

## Call it

```sh
TOKEN=$(pnpm -s dev-token <institution id from the seed output>)
curl -i -H "Authorization: Bearer $TOKEN" localhost:3001/v1/courses            # the first page
curl -i -H "Authorization: Bearer $TOKEN" localhost:3001/v1/courses/<course id> # note the ETag
# PATCH changes only the fields sent; If-Match stops it overwriting someone else's save
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'If-Match: "<etag>"' \
  -H 'content-type: application/merge-patch+json' -d '{"title":"New title"}' \
  localhost:3001/v1/courses/<course id>
```

[Using the API](../consumers/quickstart.md) goes through this from a client's side.

## Against a real Postgres

```sh
pnpm --filter @catalogue/core db:migrate                  # the tables, in Postgres on localhost:5432
pnpm --filter @catalogue/core seed university-catalogue --seed 42
pnpm --filter @catalogue/api dev                         # :3001
```

`DATABASE_URL` overrides the address (see `apps/api/.env.example`). After a change to
`packages/core/src/db/schema.ts`, `pnpm --filter @catalogue/core db:generate` writes the migration.

## Traces, the CLI and the web app

```sh
pnpm devtools                                            # traces, logs and metrics at http://127.0.0.1:4318
CATALOGUE_TOKEN=$TOKEN pnpm -s --filter @catalogue/cli catalogue courses get <course id>
pnpm --filter @catalogue/web dev                         # http://localhost:3000
```

## Behind Kong

```sh
cd apps/api && TRUST_INCOMING_TRACE=true pnpm dev:memory # the API, joining Kong's traces
pnpm gateway:up                                          # from the root: Kong on https://localhost:8443
pnpm gateway:smoke                                       # 404 on /health, 401, 413, HSTS, 429
pnpm gateway:down
```

[Running it in production](../operations/running-in-production.md) explains why the gateway is
there and what it does.

## As production runs it

```sh
docker build -t course-catalogue-api .                    # from the root: the production image
docker run --rm -e DATABASE_URL=postgres://... course-catalogue-api node src/migrate.ts   # once per deploy
docker run -p 3001:3001 -e DATABASE_URL=postgres://... -e JWT_SECRET=... course-catalogue-api
pnpm image:smoke                                         # all of it against Postgres 17 in Docker
```

The image runs as `NODE_ENV=production`, so it refuses to start without a `postgres://`
`DATABASE_URL` and a token issuer. Outside Docker, `pnpm -C apps/api migrate` is the same
migration job. [Zero-downtime migrations](../operations/zero-downtime-migrations.md) explains why
it runs apart from the server.

## These docs

```sh
cd apps/api
pnpm docs:dev       # http://localhost:4321, with live reload
pnpm docs:check     # every page's frontmatter
```
