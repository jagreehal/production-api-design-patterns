# Building a production API

A small HTTP API built the way you would run it in production, with every decision explained:
the version you might write first, the version kept, and why. The example is a course catalogue
that schools, universities and training providers manage, served by Express 5 over a TypeScript
core, Postgres and Drizzle, with Kong in front.

**Read the book:** the pages under [`apps/api/docs/`](apps/api/docs/start/introduction.md), published as a site to
GitHub Pages by `.github/workflows/pages.yml`. To read it locally, run `cd apps/api && pnpm docs:dev`.

## Contents

**Start here:** [Introduction](apps/api/docs/start/introduction.md) · [Run it](apps/api/docs/start/run-it.md)

1. [Shaping the code](apps/api/docs/code/one-core-thin-callers.md): one core, thin callers, failures as values
2. [HTTP design](apps/api/docs/http/resources-and-methods.md): resources, paging, status codes, Problem Details, ETags, idempotency, caching
3. [The contract](apps/api/docs/contract/generate-the-openapi-document-then-test-it.md): a generated, tested OpenAPI document and what `/v1` promises
4. [Security](apps/api/docs/security/gateway-and-node.md): what the gateway owns and what the service must still do
5. [Data and consistency](apps/api/docs/consistency/one-transaction-course-history-event.md): one transaction, an outbox, uniqueness
6. [Running it in production](apps/api/docs/operations/running-in-production.md): probes, shutdown, migrations, traces, alerts, runbooks
7. [Using the API](apps/api/docs/consumers/quickstart.md): the client's side

[Problem types](apps/api/docs/problems/index.md) · [Case study](apps/api/docs/case-study/the-example-domain.md) ·
[Appendix: *The Design of Web APIs*](apps/api/docs/appendix/design-review.md)

## Run it

```sh
pnpm install
pnpm check                      # format, lint, typecheck, every test
cd apps/api && pnpm dev:memory  # the API on :3001, on in-process Postgres, seeded
```

Node 24 and pnpm; nothing else to install. [Run it](apps/api/docs/start/run-it.md) covers a real Postgres,
tokens, the CLI, the web app and the gateway.

```
packages/core   @catalogue/core   the domain: rules, Postgres stores (Drizzle), auth, telemetry setup
apps/api       @catalogue/api   Express 5 + express-zod-api: HTTP in, core call, JSON out; the book
apps/cli       @catalogue/cli   argv in, core call, JSON on stdout
apps/web       @catalogue/web   TanStack Start server functions call the core in-process
gateway/                        Kong: TLS, rate limits, request ids, trace start
```

[`apps/api/README.md`](apps/api/README.md) is the service's own reference: configuration,
layout, tests and load tests.
