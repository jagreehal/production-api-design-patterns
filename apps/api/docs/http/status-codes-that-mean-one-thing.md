---
title: "Status codes that mean one thing"
summary: "Why each status code maps to one situation and a stable code, so a client can decide what to do without parsing a message."
sidebar:
  order: 30
---

**First attempt.** `400` for anything the client got wrong, `404` for anything missing.

The client then cannot tell "your JSON has a typo" from "this course code belongs to another
course", and must parse messages to decide.

**What we kept.**

| Status | Code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | The body is not valid JSON. |
| 400 | `VALIDATION_FAILED` | The request does not match the schema. `details.issues` lists each problem with its path. |
| 401 | `UNAUTHORIZED` | No token, or one we do not trust. `WWW-Authenticate: Bearer realm="course-catalogue-api"` names the scheme (RFC 9110). |
| 402 | `PAYMENT_REQUIRED` | The caller's institution is locked for an unpaid subscription (legacy answers the same). |
| 403 | `FORBIDDEN` | The caller can see the institution's catalogue but may not edit it. |
| 404 | `NOT_FOUND` | No such course, or one the caller has no rights to. They answer alike. |
| 405 | `METHOD_NOT_ALLOWED` | The path exists, but not with this method. |
| 409 | `INSTITUTION_MISMATCH`, `IDEMPOTENCY_KEY_IN_USE` | The body moves a course to another institution; or a request with the same key is still running. |
| 412 | `COURSE_CHANGED` | Someone saved the course after your `If-Match`, or `If-Match` was a weak ETag. Nothing was written. |
| 413 | `PAYLOAD_TOO_LARGE` | The body is over 1 MB. |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | The body is not JSON. |
| 422 | `COURSE_REJECTED`, `INSTITUTION_NOT_FOUND`, `IDEMPOTENCY_KEY_REUSED` | The request is well-formed and breaks a rule. |
| 428 | `PRECONDITION_REQUIRED` | A PUT or PATCH without `If-Match`. Nothing was written. |
| 429 | (gateway) | Too many requests. Wait `Retry-After` seconds. |
| 500 | `INTERNAL_ERROR` | Our fault. Quote the `requestId`. |

Two choices deserve a reason:

- **400 for shape, 422 for rules.** A client fixes a 400 by fixing its code. A user fixes a 422
  by changing the data.
- **An unknown institution on POST answers 422, not 404.** The URL `/v1/courses` exists, and a
  body field named something that does not exist.

Each code has its own page under [Problem types](../problems/index.md).
