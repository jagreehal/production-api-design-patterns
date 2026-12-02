---
title: "Running it in production"
summary: "What must sit in front of a Node API, what its production image holds, how it takes its configuration and secrets, and how probes and graceful shutdown let a platform deploy it without dropping requests."
sidebar:
  order: 10
---

A Node process that answers requests on a laptop is not yet a service. Production adds a
platform around it: something in front that faces the internet, an orchestrator that starts,
probes and stops it, and a place for its secrets. This page covers what the service expects from
each, and why the line sits where it does.

The repo ships the image and the edge, not the platform. The `Dockerfile` at the repo root
builds the production image; `gateway/kong.yml` is a worked example of the edge. There are no
Kubernetes manifests: the probes, the drain and the migration job below are what they must wire
up.

## The image

**First attempt.** Build the TypeScript to JavaScript, copy the workspace into an image with
every dependency, and start it with `pnpm start` as root.

The image then carries compilers, test tools and the source of apps it never runs. The built
output can drift from what the tests ran. A process running as root turns any code-execution bug
into root in the container.

**What we kept.** A two-stage build. The first stage installs the API's workspace packages, builds
the core, and runs `pnpm deploy --prod`, which copies `@catalogue/api` with only its production
dependencies into one folder. The second stage is `node:24-slim` with that folder and nothing
else. It runs `node --import ./src/instrumentation.ts src/server.ts` as the unprivileged `node`
user, with `NODE_ENV=production` and port 3001 exposed. The API's `src/*.ts` runs as written:
Node strips the types, as it does in the tests, so there is no build output to drift.
`.dockerignore` keeps `.env` files, `node_modules`, the other apps and the gateway out of the
build context.

**Why.** A small image has less to patch and less to exploit. Running the same files the tests
ran removes a class of "works in CI, fails in production" bugs. `pnpm image:smoke`
(`scripts/image-smoke.sh`) proves the image against Postgres 17 in Docker: the migration job runs
twice (the second time a no-op), the server starts with production config, `/ready` answers 200,
a request without a token gets a 401 `application/problem+json` body, and the process is not
root. CI runs it on every pull request.

## Something sits in front

**First attempt.** Expose Node directly, and add TLS and a rate limiter in Express.

A per-process limiter counts per pod. With three pods the real limit is three times the setting,
and every deploy resets it. TLS in Node means certificates in every pod and a rotation story for
each one.

**What we kept.** Node serves plain HTTP and counts no requests. A gateway or load balancer in
front terminates TLS and rate-limits. `gateway/kong.yml` shows the rules that belong there:

- routes for exactly the contract's paths, HTTPS only, so anything else answers 404 at the edge;
- `rate-limiting` per client IP, 20 a second and 600 a minute;
- `request-size-limiting` at 1 MB, with `express.json({ limit: '1mb' })` in Node as the backstop;
- `correlation-id`, which sets `x-request-id`, and HSTS on every answer, including the 413s and
  429s Node never sees;
- `opentelemetry`, which starts each trace at the edge.

`/health`, `/ready` and `/openapi.json` are not routed. Probes call the pod directly.

**Why.** The gateway sees every pod's traffic, so it can count it, and it refuses a flood before
the flood costs a Node process anything. The contract's 429 is a promise about the deployment,
not one Node keeps. Without a gateway the API still works, but nothing stops a flood.
[What the gateway owns, what Node owns](../security/gateway-and-node.md) has
the full split, including why Node still verifies every token.

Two settings tie Node to the gateway. `server.keepAliveTimeout` is 65 seconds, longer than
Kong's 60-second upstream keep-alive, so Node never closes a socket Kong is about to reuse. The
reverse shows up as intermittent 502s under load. `TRUST_INCOMING_TRACE=true` lets Kong's
`traceparent` parent Node's spans; see
[Traces start in the caller](./traces-start-in-the-caller.md).

## Configuration and secrets

**First attempt.** Read `process.env` wherever a value is needed, with a fallback.

A typo or a missing secret then surfaces on the first request that needs it, perhaps hours
after the deploy looked healthy. A fallback that works on a laptop quietly runs in production.

**What we kept.** `src/env.schema.ts` declares every variable with node-env-resolver: its type,
default, range and whether it is secret. `src/config.ts` resolves the core's settings and the
server's own once, at startup, then applies the rules that span variables. A bad value stops the
process before it listens.

- An unset `NODE_ENV` means production, so a forgotten variable fails closed.
- Production requires a `postgres://` `DATABASE_URL` and at least one token issuer:
  `JWT_SECRET` (32 characters or more), or all three of `JWT_PUBLIC_KEY_FILE`, `JWT_ISSUER`
  and `JWT_AUDIENCE`. Production never falls back to the development secret.
- Secrets are given as references, such as
  `DATABASE_URL=aws-sm://course-catalogue-api/database-url`. Config fetches them from AWS Secrets
  Manager (region from `AWS_REGION`), so the value never sits in the deployment's environment.
- `DD_API_KEY` and `TRUST_INCOMING_TRACE` are plain values. `src/instrumentation.ts` reads them
  before config resolves.

`pnpm env:describe` lists every variable without reading a value; `pnpm env:check` validates the
current environment; CI fails when `.env.example` drifts from the schema.

**Why.** A process that refuses to start is caught by the rollout: the new pods never become
ready and the old ones keep serving. A process that starts with a bad value is caught by a user.

References resolve once, at startup. Rotating a secret in Secrets Manager reaches a pod only when
the pod restarts, so a rotation is a rolling restart.

## Liveness and readiness

**First attempt.** One `/health` endpoint that checks the database, used for both probes.

When the database has a blip, every pod fails its liveness probe and the orchestrator restarts
all of them at once. Restarting does not fix a database, and the restart storm adds load just as
it recovers.

**What we kept.** Two endpoints, in `src/http/routes/health.ts`:

| Endpoint | Answers 200 when | Otherwise | For |
| --- | --- | --- | --- |
| `GET /health` | the process can serve a request | no answer, or 500 | the liveness probe |
| `GET /ready` | `select 1` succeeds and the server is not draining | 503 `NOT_READY` | the readiness probe |

Neither needs a token, the gateway never routes them, and neither is traced: a probe every few
seconds is not a request worth a span.

**Why.** Liveness asks "should this process be killed?", and only a wedged process should be.
Readiness asks "should this process get traffic?", and a pod that cannot reach its database
should not. Keeping them apart means a database outage takes pods out of rotation without
restarting them, and they come back on their own when the database does.

## Graceful shutdown

**First attempt.** Exit on SIGTERM.

Requests in flight are cut off. The load balancer keeps sending new ones to the pod for a few
seconds, because it has not noticed yet, and those fail too. The relay may stop halfway through a
batch, and the last spans never leave the process.

**What we kept.** `@godaddy/terminus` handles SIGTERM and SIGINT in `src/server.ts`, in order:

1. `/ready` answers 503 for `SHUTDOWN_DRAIN_MS` (5 seconds by default). The process still serves
   requests, while the orchestrator and the gateway notice and stop sending new ones.
2. The server stops accepting connections. Requests in flight get 10 seconds, then their sockets
   close.
3. The outbox relay finishes the batch it holds, and the database pool closes.
4. Telemetry flushes, last, so the spans and logs of the drain itself are sent. A flush that fails
   is written to stderr and does not turn a clean stop into a failed one.

The process exits 0. The orchestrator's grace period (Kubernetes' `terminationGracePeriodSeconds`,
30 seconds by default) is the hard deadline, so the drain, the 10 seconds and the flush must fit
inside it.

**Why.** Endpoints are removed from a load balancer asynchronously. The drain covers that gap, so
a rolling deploy drops no requests. Finishing the relay's batch matters because an abandoned batch
keeps its lease until it expires and is then published again.

## One process per container

`src/server.ts` runs one Node process with one event loop: no `cluster`, no worker pool, no
process manager. Scale by running more containers. The orchestrator already restarts, places and
counts processes, and it sees each one's probes and resources. A process manager inside the
container would hide crashes from it and share one readiness answer between several processes.

With a publisher configured, every pod runs the outbox relay. That is safe because the relay
claims rows with `FOR UPDATE SKIP LOCKED` and a lease, so two pods never take the same event.
With `OUTBOX_PUBLISHER=none`, no relay runs and events wait in the table.

## What Node deliberately does not do

- **TLS.** The gateway terminates it.
- **Rate limiting.** The gateway counts across pods.
- **Retries.** Kong retries once, on connection failures only, never after a request has reached
  Node. Clients retry writes with `Idempotency-Key`; see
  [Safe retries](../http/safe-retries-idempotency-key.md).
- **Schema migrations.** The server never migrates Postgres at startup. The same image runs
  `node src/migrate.ts` once per deploy, before the rollout; see
  [Zero-downtime migrations](./zero-downtime-migrations.md).
- **Trace sampling across services.** Once Kong starts the trace, a collector decides what to keep.
- **Publishing events to a broker.** `OUTBOX_PUBLISHER` stays `none` in production until a broker
  adapter exists. The in-process emitter would mark events published with nobody listening.
