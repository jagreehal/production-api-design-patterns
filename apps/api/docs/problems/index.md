---
title: "Problem types"
summary: "What each error's type URL names, and the status and page for every error code this API sends."
sidebar:
  order: 1
---

Every error body is RFC 9457 Problem Details. Its `type` is a URI that identifies the problem:
the `code` in lower case with `_` as `-`, under `https://jagreehal.github.io/production-api-design-patterns/problems/`.
RFC 9457 asks that a `type` URI, when dereferenced, give people documentation of the problem.
Each page in this part is that documentation, and the type URL resolves to it on this book's
site: `.../problems/course-changed` is [COURSE_CHANGED](course-changed.md).

A client branches on `code` (or on `type`, which carries the same information), never on
`detail`. The list is open: new codes may appear within `/v1`, so handle an unknown code by its
status. How to read the body and when to retry is in [Handling errors](../consumers/handling-errors.md).

| Code | Status | Retry? |
| --- | --- | --- |
| [BAD_REQUEST](bad-request.md) | 400 | No |
| [VALIDATION_FAILED](validation-failed.md) | 400 | No |
| [UNAUTHORIZED](unauthorized.md) | 401 | With a new token |
| [PAYMENT_REQUIRED](payment-required.md) | 402 | No |
| [FORBIDDEN](forbidden.md) | 403 | No |
| [NOT_FOUND](not-found.md) | 404 | No |
| [METHOD_NOT_ALLOWED](method-not-allowed.md) | 405 | No |
| [INSTITUTION_NOT_FOUND](institution-not-found.md) | 422 | No |
| [INSTITUTION_MISMATCH](institution-mismatch.md) | 409 | No |
| [COURSE_CHANGED](course-changed.md) | 412 | After a fresh read |
| [PRECONDITION_REQUIRED](precondition-required.md) | 428 | With `If-Match` added |
| [COURSE_REJECTED](course-rejected.md) | 422 | No |
| [IDEMPOTENCY_KEY_IN_USE](idempotency-key-in-use.md) | 409 | Yes |
| [IDEMPOTENCY_KEY_REUSED](idempotency-key-reused.md) | 422 | No |
| [PAYLOAD_TOO_LARGE](payload-too-large.md) | 413 | No |
| [UNSUPPORTED_MEDIA_TYPE](unsupported-media-type.md) | 415 | No |
| [INTERNAL_ERROR](internal-error.md) | 500 | Yes |
| [NOT_READY](not-ready.md) | 503 | Not seen by clients |

A `429 Too Many Requests` comes from the gateway, not this service. Its body is the gateway's own,
not Problem Details, so it has no page here: wait the `Retry-After` seconds and retry.

**Why one page per type.** A `type` that resolves to a page lets a developer who meets an
unfamiliar error paste the URL into a browser and learn what it means and what to do. The URI is
an identifier first: the API never fetches it, and a client must not need the page to handle the
error.
