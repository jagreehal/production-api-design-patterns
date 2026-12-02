---
title: "Lost updates: ETag and If-Match"
summary: "How a required If-Match carrying the course's ETag turns a silent lost update into a 412 the client can recover from."
sidebar:
  order: 60
---

**First attempt.** Last write wins.

Two registrars open the same course. One fixes the code; the other fixes the title and saves a
minute later with the old code. The first fix disappears, and nobody sees an error.

**What we kept.** Every read and save returns an `ETag` (the course's `updatedAt` in milliseconds).
PUT and PATCH require it back as `If-Match`.

```http
GET /v1/courses/665f...             →  200, ETag: "1717200000000"
PATCH /v1/courses/665f...
If-Match: "1717200000000"           →  200, ETag: "1717200004512"
PATCH /v1/courses/665f...  (stale)
If-Match: "1717200000000"           →  412 COURSE_CHANGED, nothing written
```

**Why.** A stale write fails loudly, and the 412 message tells you the recovery: read again,
reapply, retry. Legacy writes also move `updatedAt`, so a `/v1` save made from a read older than
a legacy edit fails too. `If-Match` is required, not optional: an optional guard protects only the
clients that remember it. A weak ETag never matches, so it answers 412.

**First attempt.** A missing `If-Match` fails request validation like any other required input:
`400 VALIDATION_FAILED` with the issue on `if-match`.

**What we kept.** A save without `If-Match` answers `428 PRECONDITION_REQUIRED` (RFC 6585), from
`requireIfMatch` in `apps/api/src/http/routes/courses.ts`. Nothing is written.

**Why.** A 400 means "your request is malformed; fix your code". A missing precondition is a
different mistake with a different fix: read the course and send its `ETag`. Its own status and
code let a client tell the two apart without reading `details.issues`. See
[PRECONDITION_REQUIRED](../problems/precondition-required.md).
