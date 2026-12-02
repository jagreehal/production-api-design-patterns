---
title: "Where awaitly stops"
summary: "How far the core's Result library reaches: callers depend on the shape of a Result and its tagged errors, never on the library that builds them."
sidebar:
  order: 50
---

## The question

`@catalogue/core` uses [awaitly](https://www.npmjs.com/package/awaitly) to write `saveCourse` as a
workflow of steps that can fail. Should awaitly stay inside the core, or should the core return
awaitly's `Result` and tagged errors to `@catalogue/api`?

## The decision

**The core exposes what can fail, not how it runs.** awaitly's workflows are how the core is
built. The typed list of failures is part of its public interface.

| Layer | Owns | Uses from awaitly |
| --- | --- | --- |
| `@catalogue/core` internals | Business rules, workflow orchestration | `run`, steps, `ok`/`err`, `AsyncResult` |
| `@catalogue/core` public API | What can fail: `Result<T, E>` with tagged errors | The shape of `Result` and `TaggedError` |
| `@catalogue/api` | HTTP: an exhaustive error mapping, `ApiProblem` | **No direct runtime dependency**, and none of its execution abstractions. Plain TypeScript on the core's types |
| `contracts/openapi.json` | Transport schemas and documented responses | Nothing |
| `awaitly-analyze` (API dev dependency) | Reads the core's `saveCourse` source at build time to draw its state machine | Its own copy |

The boundary follows four principles, whatever library runs inside the core:

- expose business failures;
- keep workflow orchestration inside the core;
- keep transport decisions out of the core;
- do not make callers adopt the core's execution model.

Because the core knows nothing about HTTP, a queue worker, a CLI or a scheduled job can use it
as it is.

## Three kinds of failure

| Failure | Example | How it is handled |
| --- | --- | --- |
| A business rule says no | `CourseRejected`, `CourseChanged` | A typed error in the `Result` → its own 4xx |
| The database fails | Postgres is down; a stored row the schema cannot read | The store returns `DbError` in the `Result` → 500 |
| A bug: anything else that throws | A defect in `saveCourse`'s own code; a throw outside a workflow | Inside a workflow, `UnexpectedError` in the `Result` → 500. Outside one, `toProblem` in `apps/api/src/http/factories.ts` → 500, unless it is an `http-errors` `HttpError` (auth's 401, body-parser's 413, routing's 404) or body-parser's malformed JSON, a `SyntaxError` that `createError(400, err)` gives a status without making it an `HttpError`, which answers 400 `BAD_REQUEST`. An error merely shaped like one is still a 500 |

`Promise<Result<T, E>>` can still reject, and TypeScript cannot rule that out. The types cover
the first two kinds of failure and a bug inside a workflow; the global handler covers a bug
anywhere else. In every 500 path the
cause goes to internal telemetry: the request span and one log line. The client gets only the
public `ApiProblem` (`Internal error, please try again or contact support`): no database error
and no stack trace.

Internal telemetry is not automatically a safe place for everything, so diagnostics are
redacted before they leave the process. `ATTRIBUTE_REDACTOR` in `packages/core/src/telemetry.ts`
is the one policy:

- autotel applies it to span attributes **and** span events, so `exception.message` and
  `exception.stacktrace` from `recordError` are covered by key rules and value patterns (emails,
  tokens, card numbers and so on);
- it adds Postgres value patterns, because its error text quotes row values that no generic
  pattern recognises (`Key (institution_id, code)=(...) already exists`,
  `invalid input syntax for type uuid: "..."`);
- the 500 log line also goes to stdout, which no span processor sees, so `sendProblem` redacts
  its message and stack with `createStringRedactor(ATTRIBUTE_REDACTOR)`.

Patterns cannot recognise every kind of PII in free text. A new error type that quotes values
needs its own pattern and a row in `packages/core/src/telemetry.test.ts`.

## Why return a Result

### Every declared failure appears in the type

```ts
// packages/core/src/courses/index.ts
export type SaveCourse = (args: SaveCourseArgs) => Promise<Result<SaveCourseResult, SaveCourseError>>;
```

`SaveCourseError` is a union of ten errors. A caller cannot use `value` until it checks `ok`, and
the compiler knows every declared `error` the caller can receive in the `Result`.

### The compiler keeps the API's mapping complete

The API keeps one status table per error union and one switch with a `never` check.
[One exhaustive map from errors to HTTP](./one-exhaustive-map-from-errors-to-http.md) shows
the code. The statuses a domain error may map to are `ErrorStatus`, from `NEGATIVE_STATUSES` in
`apps/api/src/http/factories.ts`: 400, 401, 403, 404, 409, 412, 422, 500 and 503.

Three checks run in the build: the status table must have every error type as a key, every
status must be an `ErrorStatus`, one a domain error may map to (a `200` does not compile), and
the switch must handle every error type. Separately, the save routes build their documented
`statusCode` list from the same table (`SAVE_COURSE_STATUSES`), and each `ApiProblem` reads its
status from it. So the documented error statuses and the statuses actually sent come from one
source, which makes drift unlikely. Transport statuses are listed by hand on the routes (400 for
an invalid body, 413 for one over the body limit, 415 for one that is not JSON), and contract
tests cover them.

What happens when someone, a person or a coding agent, adds a business rule:

1. They add `CourseLocked` to `SaveCourseError` in the core.
2. `tsc` fails in the API in two places: the status table has no `CourseLocked` key, and the
   switch's `never` check finds an unhandled type.
3. They add the status and the case. The status must be an `ErrorStatus`. The API's error
   mapping then type-checks, and its documented OpenAPI statuses update by themselves.
4. `apps/api/src/http/errors.test.ts` fails to compile too. Its expected answers are keyed by
   every error type and written out by hand, not read from `SAVE_COURSE_STATUS`, so they need a
   `CourseLocked` row that says which status, code and details are **right**.

The compiler checks that every declared failure has a handler. Tests check that each one is handled
correctly. No checklist or AGENTS.md note is needed for the first, but the compiler cannot do the
second: `409` and `422` both type-check. The hand-written test rows are the second opinion.

### Why keep both the table and the switch

They look like duplicates but do different jobs. The table is plain data that the OpenAPI
documentation reads. The switch lets TypeScript narrow each error to its own type, so a case can
use that error's fields (`error.violations`, `error.courseId`). Combining them into one generic
error-mapping helper would add more complexity than it removes.

### Why the API uses a plain switch, not `TaggedError.match`

`TaggedError.match` would also be exhaustive. The API uses a plain switch because:

- the API has no direct dependency on awaitly and uses none of its runtime abstractions, so
  there is no second awaitly version to keep in step (the API still runs awaitly through the
  core, so the dependency is indirect);
- TypeScript's own narrowing does the job, so no awaitly feature is needed for it;
- it does not depend on class identity;
- a reader, or an agent, can follow the code without knowing awaitly.

## The alternatives

| Approach | Exhaustive errors | Coupling | Verdict |
| --- | --- | --- | --- |
| The core throws | No | Low | Rejected |
| Return awaitly's `Result` | Yes | The core's types are awaitly's types | **Chosen** |
| Re-export `Result` from the core | Yes | Indirect type dependency | Not yet: nothing needs to name it |
| A core-owned structural `Result` | Yes | Structure only | Available whenever it is wanted |

### The core throws

[Return failures as values](./return-failures-as-values.md) shows the `try`/`catch` this
would need.

This loses exhaustiveness: `e` is `unknown`, so a new business error can fall through to a 500
without a compile error. It treats a broken rule the same as a crash. It also depends on class identity through
`instanceof`, which can fail when errors come from different copies of the same package.

### A core-owned `Result`

TypeScript compares types by shape, so the core could declare its own type:

```ts
export type SdkResult<T, E> = { ok: true; value: T } | { ok: false; error: E };
```

awaitly 7.3.0's `Result` is `{ ok: true; value } | { ok: false; error; cause? }`, which can be
assigned to that type directly, with no conversion at runtime. It is cheap, but nothing needs it
yet. Add it if the core ever has to stop depending on awaitly's types.

### Re-exporting awaitly's `Result`

The API never names the type. It infers it with `Awaited<ReturnType<SaveCourse>>`. A
re-export would be an export nobody uses. Add it when a consumer has to write the type out.

## How small the coupling is

The API depends on the **shape** of what the core returns:

- A `Result` is a plain object: `{ ok: true, value }` or `{ ok: false, error }`.
- Every tagged error has string `type` and `_tag` fields. The switch reads `type`.

The API's switch reads a string field, not `instanceof`, so nothing at this boundary depends on
class identity.

## Versions

Only the core lists `awaitly` as a dependency. The API does not import it, but depends on it
indirectly through the core: if awaitly breaks at runtime, saves break. `awaitly-analyze`
brings its own copy for its build-time analysis. If another package needs awaitly at runtime
later, pin it through a pnpm catalog so there is one version. A peer dependency is not needed
just to keep versions aligned.

## Rules

These apply to business operations whose failures callers must tell apart. A trivial utility
that can only succeed or crash does not need a `Result`.

1. A core function that can fail due to a business rule returns `Result<T, SomeError>`, where
   `SomeError` is a union of tagged errors exported from the core.
2. Expected business failures are returned as typed errors, never thrown. So are database
   failures: each store function is a plain `fn(args, deps)` that returns `DbError` instead of
   throwing, and `createCourseStore` only binds them to the connection. Anything else that
   throws is a bug, caught by the workflow (as `UnexpectedError`) or by the API's global
   handler. All of these answer 500.
3. The API has no direct runtime dependency on awaitly and uses none of its execution
   abstractions (it reaches awaitly only through the core, plus `awaitly-analyze` at build time).
   It narrows on `result.ok` and `error.type`.
4. Each core error union has one status table in the API, typed with
   `satisfies Record<Error['type'], ErrorStatus>`, and one exhaustive switch. The routes document their
   statuses from that table.
5. Diagnostics go to internal telemetry, subject to redaction and sensitive-data policies.
   Clients only see the public `ApiProblem` JSON.
6. awaitly types never appear in response bodies or `contracts/openapi.json`.
7. Every `message` and `details` an `ApiProblem` sends is written for the public. The switch
   writes its own messages; it forwards core text only where that text is itself the public
   contract (`CourseRejected`'s violations, the legacy wording). Causes and other diagnostics are
   never serialised into a response.
