---
title: "Tests by layer"
summary: "Which layer tests what, from pure rules to the production image and the gateway, so each test checks what only its layer can."
sidebar:
  order: 90
---

| Layer | Runs against | Example |
| --- | --- | --- |
| Rules | nothing | `rules.test.ts`: weights, clashes, warning codes |
| Operations | fake store functions | `save-course.test.ts`, `find-courses.test.ts` |
| HTTP boundary | the app with fake deps | `app.test.ts` sweeps every documented route for headers and error bodies |
| Contract | the routing | `contract.test.ts`: drift, names, headers, 429, 400 on every input |
| Integration | the app over HTTP, in-memory PGlite | `courses.test.int.ts`: every status, 304, merge-patch, 402 |
| Entry point | the real server as a child process | `server.test.int.ts`: shutdown and the telemetry contract |
| Deployment | the production image on Postgres 17, or Kong in front of the API | `scripts/image-smoke.sh` (`pnpm image:smoke`): migrations, production config, `/ready`, a 401, a non-root user. `gateway/smoke.sh` (`pnpm gateway:smoke`): each edge rule from outside |

Security tests put the reason in the assertion, so a red test explains the risk:

```ts
expect(response.status, 'an auth failure must never let the request through').toBe(500);
```

**Why.** Each layer tests what only it can. The integration tests use real Postgres (PGlite, in the
process) because transactions and unique indexes need one. Fake deps make the HTTP tests fast enough to sweep every route. Every integration test starts from a seeded scenario: see
[Starting from a known state](./known-state.md). The two smoke scripts are the outermost layer:
shell scripts that need Docker, so `pnpm check` does not run them; CI runs each in its own job
(`image` and `gateway` in `.github/workflows/ci.yml`).
