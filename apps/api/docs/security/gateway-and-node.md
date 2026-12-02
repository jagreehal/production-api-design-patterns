---
title: "What the gateway owns, what Node owns"
summary: "Which security controls belong at the gateway, which the Node service must keep for itself, and why a per-process rate limiter gives you a false limit."
sidebar:
  order: 10
---

A production API runs behind an API gateway: Kong, or an implementation of the Kubernetes Gateway
API such as Kong Ingress or Envoy Gateway. The gateway decides which traffic reaches your pods.
Your Node code validates each request and answers it. This part of the book is about drawing that
line, then hardening what sits on the Node side of it.

**First attempt.** Rate limiting, TLS and request timeouts in Express middleware.

Each pod counts only its own requests, so a limit of 100 a minute becomes 100 a minute per pod.
With three pods the real limit is three times the setting, and every deploy resets the count.

**What we kept.** The gateway owns TLS, rate limits, WAF rules and edge timeouts. Node adds one
defence-in-depth file, `apps/api/src/http/security.ts`, and verifies every token itself.

**Why.** The gateway sees every pod's traffic and drops an attack before it costs a process.
Node's own headers cover you when a gateway rule goes missing.

## Production needs something in front

Node serves plain HTTP and counts no requests. Without a gateway or load balancer in front, the
API still works, but nothing stops a flood. The contract's `429` is a promise about the
deployment, not one Node keeps. A per-process limiter is left out on purpose, for the reasons
above.

Node also ignores a caller's `traceparent` (and `tracestate`, `baggage`) unless
`TRUST_INCOMING_TRACE=true` (`apps/api/src/trace-trust.ts`), so no caller picks the trace its
request lands in. Set it only behind a gateway that starts the trace itself, as Kong does.

## The gateway owns

| Control | Why the gateway |
| --- | --- |
| TLS termination and certificates | Operations rotate certificates and pick ciphers in one place. Node serves HTTP inside the cluster. |
| Rate limiting and quotas | A Node process counts its own requests. The gateway counts across every pod and drops blocked traffic before it reaches one. |
| Edge size limits and timeouts (slowloris) | The gateway rejects an oversized or stalled request before its bytes cross the cluster. |
| WAF rules, IP allow and deny lists, bot protection | Platform owns this policy and changes it without a deploy. |
| CORS for browser clients | Platform sets one policy per domain. |
| Request ids (Kong `correlation-id` plugin, header `x-request-id`) | One id follows the request from the edge through every service. |

## A working example: `gateway/kong.yml`

`gateway/kong.yml` at the repo root is a small Kong 3.9 config for this API (one service,
DB-less), and `gateway/smoke.sh` proves each row below through Kong. `apps/api/README.md`
shows how to start it (`pnpm gateway:up`, then `pnpm gateway:smoke`).

| Concern | Where | Why |
| --- | --- | --- |
| TLS, HTTPS only | Kong | The routes accept only `https`; Node serves HTTP behind it. |
| Which paths are public | Kong | Only `/v1/courses` and `/v1/courses/{id}` are routed. `/health`, `/ready` and `/openapi.json` answer 404 at the edge; probes call the pod directly. |
| Rate limits | Kong | 20 a second and 600 a minute per client IP, counted before Node does any work. One Kong node counts locally; several need `policy: redis`. |
| Body size, 1 MB | Both | Kong refuses on `Content-Length` before the bytes cross the network. `express.json` is the backstop for anything that reaches the pod. |
| Request id | Both | Kong makes it; Node keeps it if it looks like a token and quotes it in error bodies, logs and the trace. |
| HSTS | Both | Kong adds it, including to its own 413 and 429; Helmet sets it on everything Node answers. |
| Trace start | Both | Kong ignores a client's `traceparent` and starts the trace, so callers can't pick trace ids or sampling. Node drops incoming trace headers too unless `TRUST_INCOMING_TRACE=true`. |
| Token verification | Node | The core's `signIn` is shared with the CLI and web app, which bypass Kong, and a forwarded identity header can be forged by anything that reaches the pod. Kong's `jwt` plugin is in the file but commented out: legacy HS256 tokens have no `iss` and may arrive in a `token` header, so it would refuse them. |
| Which courses a caller may see | Node | Only the service knows institutions and rights. |

## Node owns

`apps/api/src/http/security.ts` holds all of it. Mount it the same way in each service:

```ts
app.disable('x-powered-by');
app.use(security({ bodyLimit: '1mb' })); // before routes
// ...routes...
app.use(problemHandler(sendProblem));    // after routes, last
```

| Piece | What it does |
| --- | --- |
| `requestId` | Keeps the gateway's `x-request-id` if it looks like a token, or makes one. Sets it on the response and in `res.locals`, where error bodies and logs read it. |
| `securityHeaders` | Helmet, tuned for a JSON API: CSP `default-src 'none'`, framing denied, HSTS, `nosniff`, `no-referrer`, the cross-origin policies. Plus `Cache-Control: private, no-cache` and `Vary: Authorization`, which Helmet does not set: no shared cache keeps one caller's data, and a client's own copy is revalidated (an `If-None-Match` gets a 304). `apps/api/test/http.ts` lists every header the tests expect. |
| `requireJson` and `express.json({ limit })` | Refuse a write that is not JSON, and back up the gateway's size limit. See [Accept JSON and nothing else](./accept-json-and-nothing-else.md). |
| `problemHandler(send)` | Runs last and answers with the service's error body (RFC 9457 Problem Details here). Without it, Express answers body-parser errors with an HTML page that shows the stack trace outside production. |

The rest of this part covers what Node does beyond the middleware:

- it verifies every token itself ([Verify every token in the service](./verify-every-token-in-the-service.md));
- it decides which institutions' courses a caller may see ([Who sees what](./who-sees-what-404-403-and-402.md));
- Zod validates every input, with bounds on writes ([Strict writes, tolerant reads](./strict-writes-tolerant-reads.md));
- clients see only messages written for them ([Errors that tell an attacker nothing](./errors-that-tell-an-attacker-nothing.md));
- every refusal writes a log line ([Refusals leave a record](./refusals-leave-a-record.md)).

CORS belongs to the gateway too. `expectHardened` fails if a response carries
`Access-Control-Allow-Origin`, which express-zod-api adds if anyone sets `cors: true`.

## Rate limiting in Node

Add it only when the limit depends on something the gateway cannot see, such as a
per-institution quota on an expensive operation. Use `express-rate-limit` with a Redis store so
every pod shares one count. Key it on the authenticated user, and set `app.set('trust proxy', 1)`
so `req.ip` names the caller rather than the gateway.

## Tests

- `apps/api/src/http/security.test.ts` mounts the middleware on a bare Express app with no
  catalogue code.
- `apps/api/src/http/app.test.ts` reads each operation from the OpenAPI document and checks its
  headers, its request id and its JSON error body. A new endpoint is covered without a new test.
- `apps/api/test/http.ts` exports `expectHardened(response)` for integration tests.
