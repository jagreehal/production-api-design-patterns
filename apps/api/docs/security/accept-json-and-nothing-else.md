---
title: "Accept JSON and nothing else"
summary: "Why a body the server cannot parse must fail with 415 rather than save an empty change."
sidebar:
  order: 40
---

**First attempt.** `app.use(express.json())`, the line every tutorial shows.

`express.json()` parses only `application/json` and silently skips other bodies. A PATCH sent as
`application/merge-patch+json` (the correct media type for merge semantics) then reaches the
route with no fields. `updateCourse` saves the stored course unchanged, records a new
version, a history entry and an event, and answers `200`. The client's change vanishes without an
error.

**What we kept.**

```ts
// apps/api/src/http/security.ts
const JSON_TYPES = ['application/json', 'application/merge-patch+json'];

export const requireJson: RequestHandler = (request, _response, next) => {
  next(
    WRITES.has(request.method) && request.is(JSON_TYPES) === false
      ? createHttpError(415, 'Send the body as application/json')
      : undefined,
  );
};

export const security = ({ bodyLimit }) => [
  requestId,
  ...securityHeaders,
  requireJson,
  express.json({ limit: bodyLimit, type: JSON_TYPES }),
];
```

Zod then validates every body. Prerequisite rows accept extra keys (legacy rows carry fields such
as `minimumGrade`), so the schema refuses any key that starts with `$`, contains a dot, or names a
prototype property, at any depth. The legacy app's query builder would read those as operators.

**Why.** A write that cannot be read must fail. Two integration tests cover both sides: a
merge-patch body saves, and a `text/plain` body answers 415 and writes nothing.
