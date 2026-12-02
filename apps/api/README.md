# course-catalogue-api

The course catalogue API: a thin Express 5 layer over a testable core, in TypeScript 7. Schools,
universities and training providers (institutions) manage their courses through it. It writes
the same `courses` tables as the legacy admin app, without its save hooks. Every rule runs
before anything is written, and the course, its history patch and a `course.saved` fact are
written in one transaction.

`/v1/courses` is the first domain, ported from the save hooks on the legacy admin app's course
model.

## Run it

```sh
pnpm install
pnpm check                         # format, lint, typecheck, every test
pnpm --filter @catalogue/core seed --list                   # named database states
pnpm --filter @catalogue/core seed university-catalogue --seed 42
pnpm dev:memory                    # :3001 on PGlite (in-process Postgres), seeded; nothing to install
pnpm --filter @catalogue/core db:migrate                   # create the tables in a local Postgres
pnpm dev                           # :3001, against Postgres on localhost:5432
pnpm devtools                      # traces, logs and metrics from pnpm dev, at http://127.0.0.1:4318
pnpm -s dev-token <institutionId>  # a dev token for that institution (--right View, --admin)
pnpm contracts                     # rewrite contracts/openapi.json from the routing
pnpm resources                     # rewrite .autocatalog/ from a source scan
pnpm docs:dev                      # the docs site, at http://localhost:4321
INSTITUTION_ID=<id> TOKEN=<token> pnpm load  # k6 load test against a running server
```

Requires Node 24. Tests and `pnpm dev:memory` need nothing running: they run PGlite (Postgres
compiled to WASM) inside the process, migrate it and seed it. Choose the data:

```sh
pnpm dev:memory -- --scenario training-provider --seed 42
```

`pnpm seed` and `pnpm dev` use a local Postgres (`postgres://localhost:5432/course_catalogue`),
overridable with `DATABASE_URL` (see `.env.example`). Run `db:migrate` first. After a change to
`packages/core/src/db/schema.ts`, `pnpm --filter @catalogue/core db:generate` writes the migration
SQL into `packages/core/drizzle/`. `DATABASE_URL=pglite:<directory>` runs PGlite on disk instead,
migrated on connect; production refuses anything but `postgres://`.

```sh
TOKEN=$(pnpm -s dev-token <institution id from the seed output>)
curl -i -H "Authorization: Bearer $TOKEN" localhost:3001/v1/courses/<course id>   # note the ETag
# PUT replaces the whole course: fields left out are cleared
curl -X PUT -H "Authorization: Bearer $TOKEN" -H 'If-Match: "<etag>"' \
  -H 'content-type: application/json' -d @course.json localhost:3001/v1/courses/<course id>
# PATCH changes only the fields sent and keeps the rest
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'If-Match: "<etag>"' \
  -H 'content-type: application/json' -d '{"title":"New title"}' localhost:3001/v1/courses/<course id>
```

### Production needs something in front

Production runs behind a gateway or load balancer that terminates TLS and rate-limits;
`gateway/kong.yml` is a worked example. Node serves plain HTTP and counts no requests, so
without one the API still works but nothing stops a flood. The contract's 429 is a promise
about the deployment, not one Node keeps. A per-process limiter in Node was left out on purpose:
with three pods the real limit is three times the setting, and it resets on every deploy.

Node also ignores a caller's `traceparent` (and `tracestate`, `baggage`) unless
`TRUST_INCOMING_TRACE=true`, so no caller picks the trace its request lands in. Set it only
behind a gateway that sets the header itself, as Kong does.

### Run behind Kong

`gateway/` at the repo root runs Kong 3.9 in Docker in front of the API on your machine, with the
edge rules in `gateway/kong.yml` (`docs/security/gateway-and-node.md` says why each one lives there):

```sh
TRUST_INCOMING_TRACE=true pnpm dev:memory   # in apps/api: the API on :3001, joining Kong's traces
pnpm gateway:up          # from the repo root: Kong on https://localhost:8443 (self-signed, so curl -k)
pnpm gateway:smoke       # 404 on /health, 401 with Kong's request id, 413, HSTS, 429
pnpm gateway:down
```

Kong sends its traces to `http://host.docker.internal:4318`, where `pnpm devtools` listens, and
starts each trace itself, so Node's spans join Kong's. That moves sampling. Node's
"every error and slow request, 10% of the rest" is decided inside one process, so once the trace
starts at Kong, Node would drop its part of nine traces in ten while Kong keeps its span, leaving
traces with nothing under the gateway. Kong keeps every trace
(`KONG_TRACING_SAMPLING_RATE=1.0`; its default is 1%, which would drop most errors before Node
sees them), so in production put an OpenTelemetry Collector between both and Datadog, and
tail-sample there: it waits for a whole trace, keeps errors and slow ones and a share of the rest,
and the services stop sampling. backend-services' `observability/otelcol.yaml` does exactly this.

### The production image

The `Dockerfile` at the repo root builds it: `node:24-slim`, the API's production dependencies
only (`pnpm deploy`), `src/*.ts` run with Node's type stripping, as user `node`. Migrations are a
job, run once per deploy before the rollout, never by the server:

```sh
docker build -t course-catalogue-api .                                  # from the repo root
docker run --rm -e DATABASE_URL=... course-catalogue-api node src/migrate.ts   # pnpm migrate, outside Docker
pnpm image:smoke   # from the repo root: Postgres 17, migrate twice, /ready, a 401, non-root
```

`docs/operations/running-in-production.md` and `docs/operations/zero-downtime-migrations.md` say why.

### Configuration

`src/env.schema.ts` declares every variable (node-env-resolver); `src/config.ts` resolves it at
startup and applies the rules that span variables. A bad value stops the process before it
listens. An unset `NODE_ENV` means production, which requires a `postgres://` `DATABASE_URL` and at least one
token issuer: `JWT_SECRET`, or all three of `JWT_PUBLIC_KEY_FILE`, `JWT_ISSUER` and
`JWT_AUDIENCE`.

In production, give secrets as references (`JWT_SECRET=aws-sm://course-catalogue-api/jwt-secret`,
`DATABASE_URL=aws-sm://course-catalogue-api/database-url`): config fetches them from AWS Secrets Manager
(region from `AWS_REGION`), so the values never sit in the deployment's environment.
`DD_API_KEY` is the exception: instrumentation reads it before config runs, so it must be a
plain value.

```sh
pnpm env:describe   # every variable, its type and whether it is sensitive; reads no values
pnpm env:check      # validates the current environment without printing values
pnpm env:example    # rewrites .env.example from the schema; CI fails when they differ
pnpm secrets:scan   # looks for hardcoded secrets; CI runs it
```

| Variable | Default | |
| --- | --- | --- |
| `NODE_ENV` | `production` | `pnpm dev` sets `development` |
| `PORT` | `3001` | |
| `DATABASE_URL` | `postgres://localhost:5432/course_catalogue` | required in production, and must be `postgres://`; `pglite:memory` or `pglite:<directory>` runs PGlite |
| `JWT_SECRET` | a dev-only secret | the legacy app's HS256 secret, at least 32 characters. Unset it once callers use the identity provider |
| `JWT_PUBLIC_KEY_FILE` | unset | an identity provider's RS256 public key (PEM). Set with the two below |
| `JWT_ISSUER` | unset | the `iss` the identity provider signs |
| `JWT_AUDIENCE` | unset | the `aud` it signs for this API |
| `LOG_LEVEL` | `info` | Winston's level |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset | any OTLP backend, as a base URL (no `/v1/traces`) |
| `DD_API_KEY` | unset | sends telemetry to Datadog EU instead. With neither set, telemetry goes to autotel-devtools on :4318 |
| `SHUTDOWN_DRAIN_MS` | `5000` | how long `/ready` answers 503 after SIGTERM before the server stops accepting |
| `OUTBOX_PUBLISHER` | `none` | `emitter` publishes `outbox` rows to an in-process EventEmitter |
| `OUTBOX_POLL_MS` | `1000` | how often the relay looks for unpublished events |

### Observability

Built to autotel's production-observability standard. `src/instrumentation.ts` holds the setup; `src/server.test.int.ts`
boots the real entry point against an OTLP receiver and proves the items below.

| What you get | Where |
| --- | --- |
| One trace per request, named by route (`GET /v1/courses/:id`), with SQL spans under it (`SELECT courses`) | http instrumentation, Express's tracing channel, autotel-drizzle |
| One wide event per request: `request.id`, `user.id`, `institution.id`, `auth.issuer`, `course.id`, `course.outcome`, `error.code` | `requestCtx.setAttributes` in the auth middleware, the handlers and `sendProblem` |
| A 5xx keeps its cause on the span (ERROR, stack) and in one log line; the client sees a generic message | `sendProblem` in `src/http/factories.ts` |
| Winston JSON logs carrying `trace_id`, also sent over OTLP | `src/logger.ts`, `WinstonInstrumentation` |
| One trace from `PUT` through the transaction to the outbox publish | the relay continues each event's stored `traceparent` |
| Metrics an alert can use: `courses.saves` by outcome; `outbox.events` by outcome (`published`, `failed`, `dead`), `outbox.delivery_lag`, `outbox.pending`, `outbox.oldest_age` | `saveCourse`, `packages/core/src/outbox/relay.ts` |
| Redaction everywhere, not only in production; health probes not traced; every error and slow request kept, 10% of the rest, in production | `init()` options |


### Writing safely

- **Who is calling.** Every request needs a token, as `Authorization: Bearer` or in the
  legacy app's `token` header. A `?token=` query string is refused, because URLs land in logs.
  The legacy app's HS256 tokens work today, and anyone holding that secret can mint one for any
  user. Set the identity provider variables and course-catalogue-api accepts its RS256 tokens
  too, checked for issuer and audience; unset `JWT_SECRET` to finish the move. The span's
  `auth.issuer` (`idp` or `legacy`) shows how far the move has got.
- **Which institution.** A token normally names its institution. An API key that covers several
  institutions gets a token with none, so the caller sends `institutionid` on each request.
  `withInstitution` in `packages/core/src/auth.ts` accepts it only when the token names no
  institution and the institution is in the user's `institutionIds`, then takes that
  institution's rights from the user's record, as the legacy app does. Anything else leaves the
  caller with no institution, so it sees no courses. `auth.institution_header` on the span says
  `accepted` or `refused`.
- **What they may do.** `packages/core/src/courses/access.ts` ports the legacy app's access check
  for the catalogue: Edit users (registrars) and institution admins write, View (teachers) and
  Approval (the curriculum committee) users read, students see nothing. Another institution's
  course answers 404, the same as a missing one.
- **No lost updates.** `GET` and every save return an `ETag`. `PUT` and `PATCH` require `If-Match` (without it,
  `428 PRECONDITION_REQUIRED`); if someone saved the course since you read it, you get `412 COURSE_CHANGED` and nothing is
  written. The store re-checks the version inside the transaction, so a race cannot slip past.
  Every legacy write path sets `updated_at`, so a legacy edit counts. One-off scripts that
  update rows without setting it do not.
- **Safe retries.** Send `Idempotency-Key` on `POST`. A retry with the same key and body
  returns the first course; a different body gets `422`. Keys last 24 hours.
- **Events.** `saveCourse` writes a `course.saved` row to `outbox` in the same transaction.
  `packages/core/src/outbox/relay.ts` claims rows (`FOR UPDATE SKIP LOCKED` and a lease, so
  several pods can run it), hands each to an `EventPublisher`, and retries failures up to 10 times. Today's adapter is an EventEmitter.
  Leave `OUTBOX_PUBLISHER=none` in production until a broker adapter exists, or events are
  marked published with nobody listening.
- **Swapping the outbox adapter.** The relay knows only `EventPublisher` (one method,
  `publish(event)`); `publisherFor` in `src/server.ts`, the composition root, is the one place
  that picks it. For Kafka: write `packages/core/src/outbox/kafka.ts` exporting `kafkaPublisher(producer)`,
  add `'kafka'` to `OUTBOX_PUBLISHER` in `src/env.schema.ts`, and add its case to `publisherFor`.
  TypeScript refuses to compile until it has one. Nothing else changes.
- **Shutdown.** `@godaddy/terminus` handles SIGTERM and SIGINT. `/ready` answers 503 for
  `SHUTDOWN_DRAIN_MS`, then the server stops accepting and gives requests in flight 10 s, the
  relay finishes its batch, the database pool closes and telemetry flushes. Keep-alive is
  65 s, longer than Kong's 60 s, to avoid 502s.

## Decisions

| Choice | Why |
| --- | --- |
| PostgreSQL with Drizzle ORM | Writing the course, its history and its outbox fact together needs one transaction. Every store takes `{ db }`, and a transaction is a `Db` too, so store functions run unchanged inside `db.transaction`. |
| Tables with no triggers | `packages/core/src/db/schema.ts` declares persistence shapes and constraints only; every rule lives in the core. Unique indexes and foreign keys are the backstop for races the rules cannot see. |
| PGlite for tests and `dev:memory` | Postgres compiled to WASM, in the process: each test file gets a fresh, migrated database and nothing needs installing. |
| awaitly Results | `saveCourse` returns `Result<SaveCourseResult, SaveCourseError>`. awaitly infers the error union from the deps passed to `run`. |
| `fn(args, deps)` | `saveCourse(args, { store })`. Tests pass a `mock<CourseStore>()`; a parity dry run would pass a recording store. |
| Zod at every boundary | HTTP bodies (`CourseInput`), and rows read back from Postgres (`Course.parse` in `packages/core/src/courses/store.ts`). |
| express-zod-api on Express 5 | Each endpoint declares Zod input and output. The same routing serves requests and builds the OpenAPI 3.2 document, so the spec and the code stay in step. |
| An anti-corruption layer in `src/http/course-contract.ts` | HTTP has its own request and response schemas and maps to and from the core. The core can change shape without API clients noticing: a change reaches the contract only through that file, and `contract.test.ts` fails when `contracts/openapi.json` moves. Responses list their fields, so internal and legacy fields (`enrolledCount`, `roomBookings`...) stay inside. |
| Express routes named from the router's tracing channel | Express 5's router (2.3+) publishes `express.router.request` on `node:diagnostics_channel`. `src/instrumentation.ts` names the HTTP server span from it (`GET /v1/courses/:id`), with nothing patched and no load-order rule. autotel's `examples/express5-tracing-channel` shows the full version. |
| Adding a domain | A core beside `packages/core/src/courses/` whose `index.ts` exports one `fn(args, deps)` per operation and a `create<Domain>(deps)` that binds them; a file in `src/http/routes/` exporting `<domain>Routes(deps)`, built from `signedInFactories`; one key in `RoutingDeps`, one line in `routing.ts`, and one line in `server.ts` to build the service. Each route names the core functions it calls (`saveCourse`, `getCourse`), so a test supplies only those; `server.ts` picks them off `core.courses`. Each endpoint's `statusCode` lists `400` and its domain's errors, spread from a `<DOMAIN>_STATUS` table beside the error mapping (see `SAVE_COURSE_STATUS` in `src/http/errors.ts`); success and 401 come from the result handler and the auth middleware. |
| Helmet for security headers | The standard Express middleware for security headers. Tuned for a JSON API in `src/http/security.ts`, it keeps the header set current and satisfies SAST rules such as Aikido's `AIK_express-without-helmet`. |
| TLS and rate limiting at the gateway | Kong, or a Kubernetes Gateway API implementation, terminates TLS, limits rates, and caps request size and time; `gateway/kong.yml` at the repo root is a working Kong config. Node adds one defence-in-depth file, `src/http/security.ts`. `docs/security/gateway-and-node.md` splits the work. |
| autocatalog | Builds the docs site from `contracts/openapi.json`, `docs/` and a source scan, serves an MCP endpoint, and gates breaking API changes in pull requests. |
| Node type stripping | No build step: `node src/server.ts`. `erasableSyntaxOnly` keeps the code inside what Node can strip. |
| oxlint + auto-anti-slop | Fast, type-aware linting on TypeScript 7. auto-anti-slop adds the house rules, and eslint-plugin-awaitly checks workflows. |

## Layout

```text
packages/core/src/
  courses/
    index.ts           createCourses(deps): the courses core, { save, update, get, find }, with its store bound
    schema.ts          Zod: CourseInput, Course, Institution
    rules.ts           the legacy save-hook rules as pure functions
    history.ts         the ops the legacy history plugin would store
    errors.ts          TaggedErrors and the SaveCourseError union
    access.ts          CatalogueUser (the token's claims) and catalogueAccess, ported from the legacy access check
    save-course.ts     saveCourse(args, deps): the only entry point that changes a course
    update-course.ts   updateCourse(args, deps): PATCH, the changed fields over the stored course, through saveCourse
    get-course.ts      getCourse(args, deps): a course the user may read
    find-courses.ts    findCourses(args, deps): a page of an institution's courses ({ courses, next }), by identifier or valid
    store.ts           the Postgres-backed CourseStore, and listCourses (keyset paging)
  db/                  connection.ts (Postgres or PGlite), schema.ts (the tables), and
                       users.ts: legacy users, read only, for the institutionid header
  outbox/
    relay.ts           EventPublisher, the EventEmitter adapter, relayOnce and startRelay
    store.ts           the Postgres-backed OutboxStore: SKIP LOCKED leases, publish marks, retries
  seed/                faker builders, named scenarios, seedScenario, the CLI
  auth.ts              verifies tokens (legacy HS256, an identity provider's RS256) and the institutionid header
apps/api/src/
  http/
    course-contract.ts the public course schemas and their mapping to and from the core
    routing.ts         every route by path; composes routes/
    routes/
      shared.ts        SharedDeps: authenticate, newId, traceparent, for every domain
      courses.ts       /v1/courses: Zod input and output, handlers that call the core
      health.ts        /health and /ready
    factories.ts       the result handler (Problem Details), the auth and ETag middleware,
                       signedInFactories for routes that need a signed-in caller
    auth.ts            reads the token and the institutionid header from the request
    errors.ts          domain errors to HTTP (an exhaustive switch)
    openapi.ts         the OpenAPI document from the routing
    security.ts        request id, Helmet headers, body limit, last error handler (reusable)
    app.ts             Express 5 app: express-zod-api routing plus /openapi.json
  env.schema.ts        every environment variable: type, default, description, sensitivity
  config.ts            resolves the schema (aws-sm:// references included) into Config
  logger.ts            Winston, JSON to stdout
  token-cli.ts         pnpm dev-token: a dev token for local calls
  dev-memory.ts        pnpm dev:memory: PGlite in a temp directory, seeded, then the server
  instrumentation.ts   autotel, loaded with --import
  server.ts            composition root
apps/api/
  test/                serve(): the app on a random port, for HTTP tests
  contracts/           openapi.json, generated and committed
  k6/                  load tests
  docs/                guides for the docs site
  .autocatalog/        autocatalog's config for this service
```

## Seeding a known state

Every integration test starts by seeding a named scenario; so can a developer reproducing a
bug report.

```ts
const graph = await seedScenario(db, 'university-catalogue', { seed: 5 });
graph.courses[0].id; // the ids it wrote, so the test can use them
```

- **Same seed, same rows.** Builders use a seeded faker instance of their own (never the
  global one, which parallel tests would share). Ids come from faker too, including assessment
  row ids. `seed.test.int.ts` checks the database holds identical rows after two seeds with the
  same number.
- **Only legal states.** `buildCourse` runs the course through the same rules `saveCourse` uses, so
  derived fields are right. `seedScenario` checks the whole graph (a duplicate code across two
  courses) and refuses, writing nothing, unless `allowInvalid`.
- **Illegal states on purpose.** Scenarios marked `invalid` hold states legacy data can contain,
  such as `previous-code-clash-incident`, where one course's code is another's previous code (the
  legacy spreadsheet import writes straight to the table, and no index can see across the two
  columns). Seed one with
  `pnpm --filter @catalogue/core seed previous-code-clash-incident --allow-invalid`.
- **Reset by default.** A seed empties `courses` (with their assessments and prerequisites),
  `institutions`, `course_history` and `outbox` first.
  The CLI refuses any host but localhost.

## Tests

| Layer | Files | Runs against |
| --- | --- | --- |
| Pure rules | `packages/core/src/courses/rules.test.ts`, `packages/core/src/courses/access.test.ts` | nothing |
| Config and auth | `src/config.test.ts`, `src/http/auth.test.ts` | nothing (a fake Secrets Manager, generated RSA keys) |
| Middleware and app | `src/http/security.test.ts`, `src/http/app.test.ts` | the Express app with fake deps; every documented route is checked |
| Outbox relay | `packages/core/src/outbox/relay.test.ts` | `mock<OutboxStore>()` |
| Orchestration | `packages/core/src/courses/save-course.test.ts` | `mock<CourseStore>()` |
| Seeding | `packages/core/src/seed/seed.test.int.ts` | in-memory PGlite |
| HTTP | `src/http/courses.test.int.ts` | the Express app over HTTP, in-memory PGlite |
| Entry point | `src/server.test.int.ts` | the real server as a child process, exporting to an in-test OTLP receiver; checks shutdown and the telemetry contract |
| Contract | `src/http/contract.test.ts` | the routing; fails when `contracts/openapi.json` is stale |
| Message contracts | `packages/core/src/courses/message-contracts.test.ts` | nothing; the `course.saved` payload and `course_history` ops match the approved bytes in `__contracts__/`, and today's schema reads the approved v1 event |
| Anti-corruption layer | `src/http/course-contract.test.ts` | nothing; every body field maps to the core, unnamed core fields stay out of responses |
| Load | `k6/courses.js` | a running server and database; not part of `pnpm check` |
| Deployment | `scripts/image-smoke.sh`, `gateway/smoke.sh` | the production image on Postgres 17; Kong in front of the API. Need Docker; CI runs each in its own job |

Each integration file gets a fresh in-memory PGlite, migrated (`withTestDb()` in
`packages/core/src/testing.ts`), so files run in parallel with no global setup. The server smoke
test and the CLI test seed a `pglite:<tmp dir>` instead, so the child process opens what the
test seeded: PGlite serves one process at a time.

## Load testing

```sh
pnpm --filter @catalogue/core seed university-catalogue && pnpm dev
INSTITUTION_ID=<institution id> TOKEN=$(pnpm -s dev-token <institution id>) pnpm load   # VUS=20 DURATION=1m
```

`k6/courses.js` creates its own courses in `setup()`, then every iteration reads a course and 20%
go on to replace it with that read's ETag. Two users editing the same course from the same read
is expected under load: the second gets 412, which counts as a success, and the `PUT not
stale` check shows how often it happens. It fails when more than 1% of requests fail, or when
p95 goes over 200 ms for a read or 500 ms for a replace.

Run on 2026-11-26, before the move to Postgres, so re-run it before relying on these figures
(laptop, k6 0.43, 10 users: 20 s ramp, 15 s
hold, 10 s ramp down): 966 requests/s, p95 9 ms for a read and 37 ms for a replace, no failed
requests. 10% of replaces got 412, because ten users shared twenty courses. Each replace writes
a history row and an outbox row, so reseed afterwards.

## Docs and the API contract

`contracts/openapi.json` is generated from the routing (`pnpm contracts`) and committed, and a
test fails when it is stale. autocatalog reads it and the guides in `docs/`:

```sh
pnpm docs:dev       # preview
pnpm docs:build     # dist/, served by node dist/server.mjs; MCP at /mcp
pnpm docs:check     # guide frontmatter and links
pnpm exec autocatalog check . --base-ref origin/main   # what CI runs: fails a PR on a breaking API change unless it has the breaking-change label
```

The stored `courses` row has no contract yet: `docs/consistency/data-contract.md` proposes an
ODCS one, checked by autotel-datacontract. `docs/operations/autotel-packages.md` gives five
whys for each autotel package used.

The site's brand lives in `brand/`. It is internal (no `audience`) until `/v1` is published to
developers.

## What is ported, and what is not

Ported from the course save hooks, with the legacy wording of every error so the legacy route can
return it unchanged:

- normalising: credits rounded to a whole number, course codes and previous codes stripped of
  separators and upper-cased, external code rules, deduped previous codes and programmes,
  blank assessment names cleared
- the institution's default credits for new courses, total weight
- soft rules (course saves with `valid: false`) and hard rules (nothing is written), in legacy
  order
- history in `course_history` with `originalValue` per op

Fixed on purpose, so a parity check will show them as allowed differences:

- A rejected save writes no history patch. Legacy writes the patch before validating.
- The assessment and prerequisite rules return one error. Legacy's callback chain can call back
  twice.

Not ported yet:

- Downstream consumers. The relay publishes `course.saved`; nothing subscribes yet.
- The restricted-user check, disabled in legacy too.
- Student access to courses. Legacy course routes already refuse students.

## Legacy behaviour kept, worth a team decision

- **One clash query, first match.** Legacy runs one lookup per check in table order;
  course-catalogue-api runs one query sorted by creation time, then id. With several clashing courses, the
  id named in the error may differ.
- **Previous codes are a lookup, not a constraint.** Codes and external codes have unique
  indexes per institution, so of two concurrent saves with the same code, the second gets
  `422 DUPLICATE_CODE`. A code equal to another course's previous code is checked by the rules
  only. `docs/consistency/uniqueness.md` proposes a `course_identifiers` table to close it; not
  built.
- **Tests run on PGlite, not production's Postgres.** Check behaviour that depends on the
  server version against a real Postgres.

## Gotchas

- Inside `db.transaction(async (tx) => ...)`, pass `tx` to store functions, never the outer
  `db`, or the write runs outside the transaction.
- PGlite serves one process at a time. A test that starts a child process seeds a
  `pglite:<directory>` and closes it before the child opens it.
- In express-zod-api, give a schema its `.meta({ id })` once and reuse that constant wherever
  the schema appears.
- `pnpm contracts` writes `contracts/openapi.json` and `brand/public/machines/save-course.json`,
  saveCourse's statechart generated by awaitly-analyze, which the catalog draws with
  autovisualizer. `contract.test.ts` fails when either is stale.
- `pnpm secrets:scan` runs in CI. A deliberate literal, such as a test fixture, carries
  `// ner-scan-ignore: <why>` on its line.
- `pnpm dev-token`, not `pnpm token`: pnpm 12 has a built-in `token` command.
- `pnpm resources` runs autocatalog's source scan. It does not recognise Drizzle tables yet, so
  `.autocatalog/` holds only `config.json` and the catalog lists no data resources.
