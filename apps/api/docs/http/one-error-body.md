---
title: "One error body"
summary: "Why every error, from any layer, is RFC 9457 Problem Details with a stable code, so a client writes one error handler."
sidebar:
  order: 40
---

**First attempt.** Each failure sends whatever is handy: `{ "error": "..." }` from one route,
Express's HTML stack page from body-parser, `{ "message": "..." }` from another.

**What we kept.** Every error, including unknown routes and malformed JSON, is RFC 9457 Problem
Details, sent as `application/problem+json`:

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/course-rejected",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "The code 'CS101' matches the code on course: 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f",
  "code": "COURSE_REJECTED",
  "requestId": "4f1c9a2e-...",
  "details": {
    "violations": [{ "code": "DUPLICATE_CODE", "message": "...", "courseId": "0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f" }]
  }
}
```

- `type`, `title` and `status` are the standard members. `type` is the code as a URI
  (`https://jagreehal.github.io/production-api-design-patterns/problems/<code in kebab case>`). It resolves to
  that code's page in [Problem types](../problems/index.md), so a developer can paste it into a
  browser. `title` is the status's reason phrase.
- `code` is stable: branch on it (or on `type`). New codes may appear within `/v1`, so handle an
  unknown one by its status.
- `detail` is for people. It may change, so never parse it.
- `requestId` matches our logs and traces. Quote it to support.
- `details` has a schema: `issues` on `VALIDATION_FAILED`, `violations` on `COURSE_REJECTED`.
  A clash violation names the other course in `courseId`. Its message names it too, in legacy's
  wording, but a client should never have to parse a message to get data out of it.

**Why.** A client writes one error handler. The contract documents `code` as an open set on
purpose: an enum would make each new code a breaking change for generated clients. The standard
shape beats a home-made `{ code, message, requestId }` body: generic clients, gateways and tools
read it without knowing this API (interoperability, chapter 9 of *The Design of Web APIs*), and
our own members ride along as extensions.
