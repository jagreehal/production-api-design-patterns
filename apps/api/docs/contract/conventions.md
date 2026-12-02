---
title: "Conventions"
summary: "The design guidelines from the earlier parts on one page, each with its reason and where the code or a test enforces it, for the next domain to follow."
sidebar:
  order: 40
---

Chapter 16 of *The Design of Web APIs* asks for guidelines even when one team owns one API:
short recipes, each with a reason. This page closes the part: it gathers the decisions the earlier pages
made one by one, so a new domain starts from them. Each says why, and where a test or the code
holds it; follow the links for the full argument.

## Naming

See [Names and units](../http/names-and-units.md).

- **Fields are camelCase** (`institutionId`, `createdAt`), never the database's `institution_id`.
  Why: clients read JSON, not tables. Where: `src/http/course-contract.ts`, checked by
  `course-contract.test.ts`.
- **An id is `id` on its own resource and `<resource>Id` everywhere else.** Why: a reader
  knows what an id points at from its name. Where: `course-contract.ts`.
- **Problem types are the code in kebab case**: `COURSE_CHANGED` is
  `https://jagreehal.github.io/production-api-design-patterns/problems/course-changed`, which resolves to the
  code's page in this book. Why: one name, two forms, never out of step, and the URL explains itself. Where: `sendProblem` in `src/http/factories.ts`.
- **operationIds are verbNoun** (`createCourse`, `findCourses`, `getReady`). Why: code
  generators turn them into method names. Where: `contract.test.ts` requires one on every
  operation.

## Ids and dates

- **Ids are UUIDs.** Why: unguessable, made anywhere, and the same type on every resource.
  Where: `Uuid` in the core's `schema.ts`, on every path and body id.
- **Dates are ISO 8601 in UTC with milliseconds** (`2026-06-01T09:30:00.000Z`). Why: a standard
  format every language parses, with no time zone to guess. Where: `createdAt` and `updatedAt`
  in `course-contract.ts`.

## Errors and status codes

See [Status codes that mean one thing](../http/status-codes-that-mean-one-thing.md) and
[One error body](../http/one-error-body.md).

- **Every error is RFC 9457 Problem Details** (`application/problem+json`) with `code`,
  `requestId` and, for some codes, `details`. Why: generic clients and gateways read the
  standard members; `code` is what this API's clients branch on. Where: `sendProblem` in
  `factories.ts`; `contract.test.ts` fails if a 4xx or 5xx is documented as anything else.
- **`code` is an open set.** Why: a new code must not break a generated client. Where:
  `ErrorBody` in `factories.ts`; the [compatibility](./compatibility.md) policy.
- **400 for the request's shape, 422 for a broken rule.** Why: a 400 is fixed in the client's
  code, a 422 by changing the data. Where: `errors.ts`; `contract.test.ts` documents 400 on
  every operation that takes input.
- **Another institution's resource answers 404**, the same as a missing one. Why: ids cannot be
  probed. Where: `courses.test.int.ts`.
- **A save from a stale read answers 412; a save without `If-Match` answers 428.** Why: the
  client learns which fix it needs, a fresh read or the missing header, without parsing
  `details`. Where: `requireIfMatch` in `routes/courses.ts`, `courses.test.int.ts`.
- **A 500 says nothing about its cause.** Why: the `requestId` finds it in our logs; an attacker
  learns nothing. Where: `toProblem` in `factories.ts`, `app.test.ts`.

## Writes

See [Lost updates](../http/lost-updates-etag-and-if-match.md),
[Safe retries](../http/safe-retries-idempotency-key.md) and
[Resources and methods](../http/resources-and-methods.md).

- **Concurrency: `ETag` on every read and save, `If-Match` required on PUT and PATCH**,
  compared strongly, so a weak ETag never matches. Why: no lost updates, not even from a client
  that forgets. Where: `IfMatch` in `routes/courses.ts`, `courses.test.int.ts`.
- **Idempotency: `Idempotency-Key` on POST.** Why: a retried create returns the first result
  instead of a duplicate. Where: the core's `save-course.ts`, "retried creates" in
  `courses.test.int.ts`.
- **PUT replaces, PATCH merges** (JSON Merge Patch, `application/merge-patch+json`). Why: each
  method keeps the meaning HTTP gives it. Where: `requireJson` in `security.ts`,
  `courses.test.int.ts`.

## Lists

See [Finding a course](../http/finding-a-course.md).

- **Every list pages with an opaque cursor**, oldest first, and `next` is null on the last page.
  Why: adding paging later is a breaking change, because clients would take the first page for
  the whole list. Where: `findCourses` in the core's `find-courses.ts` and `listCourses` in
  `store.ts` (keyset on creation time, then id); `find-courses.test.ts`.
- **No match is an empty list, not 404.** Why: a search that finds nothing has succeeded.

## Caching

See [Caching](../http/caching.md).

- **`Cache-Control: private, no-cache` and `Vary: Authorization` on every response.** Why: no
  shared cache keeps one caller's data, and a client's own copy is revalidated, so
  `If-None-Match` gets a 304. Where: `security.ts`; `test/http.ts` lists the headers every
  response must carry.

## Versioning

- **The major version is in the path (`/v1`)**, and `info.version` is the contract's SemVer.
  Within `/v1`, changes only add. Anything due to go is marked `deprecated`, and an operation
  or parameter is then answered with `Deprecation` and `Sunset` headers. Why: clients upgrade
  when they choose. Where: [Compatibility](./compatibility.md);
  `.github/workflows/ci.yml` fails a pull request that breaks `/v1` without the
  `breaking-change` label.

## Security

- **The gateway owns TLS, rate limits, edge size limits and CORS; Node verifies every token and
  decides access.** Why: the gateway sees every pod's traffic, and only the service knows
  institutions and rights. Where: [What the gateway owns, what Node owns](../security/gateway-and-node.md), `gateway/kong.yml`,
  `security.test.ts`.
