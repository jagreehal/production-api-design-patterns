---
title: "Errors that tell an attacker nothing"
summary: "How to let only messages written for the public reach clients, and turn every other error into a generic 500 with a request id."
sidebar:
  order: 60
---

**First attempt.** Send the error's own message and status.

```ts
// trust anything shaped like an HTTP error
const { statusCode, message, expose } = isHttpError(error) ? error : createHttpError(500);
```

http-errors' `isHttpError` checks the shape. Any library error with `{ status: 404, expose: true }`
would then reach the client with its own status and message, database text included.

**What we kept.**

```ts
// apps/api/src/http/factories.ts
// Trust a status only from http-errors' own class (our 401, body-parser's 413, routing).
// Anything merely shaped like one, say a client library's { status, expose }, is a 500.
const { statusCode, message, expose } =
  error instanceof createHttpError.HttpError ? error : createHttpError(500);
```

- Only `ApiProblem` messages, which we write for the public, reach clients.
- A gotcha: body-parser wraps a malformed-JSON error with `createError(400, err)`, which adds
  `status` and `expose` but leaves it a `SyntaxError`, not an `HttpError`, so this rule alone would turn it into a 500. `toProblem` matches it first and
  answers `400 BAD_REQUEST` with a fixed `detail`, because the parser's message quotes the body.
- Every other error becomes `500 INTERNAL_ERROR` with a generic message and the `requestId`.
- The cause goes to the span and one log line, with values redacted (Postgres's `Key (institution_id,
  code)=(...) already exists` included).
- If authentication throws (the user lookup fails, say), the request gets that 500 and the handler
  never runs. A test proves auth fails closed.

**Why.** Support finds the full cause from the `requestId`. The client and any attacker learn
nothing about our internals.
