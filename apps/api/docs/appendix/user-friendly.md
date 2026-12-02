---
title: 'User-friendly, interoperable (chapters 8–11)'
summary: How the courses API sends ready-to-use data, shapes operations and errors, links calls into flows, and presents itself as one focused API.
sidebar:
  order: 30
---

## 8. Data

**The book.** Send data that is ready to use: computed values, and supporting information such
as a unit next to a number. Prefer standard formats, such as ISO 8601 dates and numbers as
numbers. Group related fields and keep only the ones consumers need. Name the id `id` on its own
resource and `<resource>Id` everywhere else.

**This API.**
- The server works out `totalWeight`, rounded `credits` (or the institution's default for a new
  course sent without any) and `valid`, as [Saving a course](../case-study/saving-a-course.md)
  describes.
- The course code is normalised on save (`cs-101` becomes `CS101`).
- Assessment weights state their unit: a percentage of the final mark, totalling 100.
- `createdAt` and `updatedAt` are ISO 8601.
- References use `institutionId` and `courseId`, and assessment rows use `id`.

See [Names and units](../http/names-and-units.md).

**Departures.** A prerequisite's `courseId` is a plain string, not a UUID format. Check what
legacy has stored there before tightening it.

## 9. Operations

**The book.** Inputs go where HTTP expects them, mirror the outputs, and are kept to a minimum. A
create answers 201 with the resource, an update answers with the whole resource, and a PUT accepts
what a GET returned. Errors carry the right status, a code a program can use, where the problem
is, and every problem at once.

**This API.**
- PUT replaces and PATCH merges, and PUT accepts a GET's body as it is, ignoring read-only fields.
- 400 is for the request's shape and 422 for a broken rule. An unknown institution on create
  answers 422, not 404, because the path exists.
- A 400 lists every issue with its path. A 422 lists every violation with a code, and reports all
  identifier clashes together, each with the clashing `courseId`.
- Soft rules have codes too: `warnings` is `[{ code, message }]`.
- `code` is a stable, open set, documented in the contract. A closed enum would make every new
  code a breaking change.
- Errors are RFC 9457 Problem Details, so generic clients and gateways read the standard members
  without knowing this API. That is the interoperability the chapter asks for.

See [Status codes that mean one thing](../http/status-codes-that-mean-one-thing.md),
[One error body](../http/one-error-body.md) and [Finding a course](../http/finding-a-course.md).

**Departures.** Only the first assessment or prerequisite violation is reported. That matches
legacy on purpose ([Legacy parity](../case-study/legacy-parity.md)).

## 10. Operation flows

**The book.** Design the sequence of calls as a whole: few steps, each response giving what the
next call needs. Prevent errors rather than report them. Allow incomplete saves, reporting what is
missing as a status. Support both one call and step by step.

**This API.**
- An incomplete course saves with `valid: false` and the list of what is missing, close to the
  book's own example.
- A client can create a course in one POST, or create it and fill it in with PATCH.
- Every read or save returns the `ETag` the next write needs, and the contract declares it, so
  a generated client sees the link between calls.
- The 412's `detail` gives the recovery flow, and `Idempotency-Key` makes a retried create
  safe.

See [Lost updates](../http/lost-updates-etag-and-if-match.md) and
[Safe retries](../http/safe-retries-idempotency-key.md).

**Departures.**
- PUT requires `institutionId`, which the server already knows. A different value answers 409
  `INSTITUTION_MISMATCH`, which catches a client's mistake.
- PATCH needs a GET first, for the ETag. That is the price of never losing an update.

## 11. The API as a whole

**The book.** Give the API a clear, focused purpose. Keep business operations apart from
monitoring. Name it after its domain, not a project or a person. Put the version in the base
path. Add hypermedia or `OPTIONS` only when a consumer needs them.

**This API.** One domain, named "Course Catalogue API". The `Courses` and `Health` tags are
separate, and health is unversioned and needs no token. The base path is `/v1`, and
`info.version` is `1.0.0`, so the two agree.

**Departures.**
- The health endpoints are in the published contract though the gateway never routes them. They
  could move to an internal document.
- No hypermedia, and no split into several APIs. There is one resource and no generic clients.
  Revisit when institutions or programmes get endpoints.
