---
title: "INTERNAL_ERROR"
summary: "Something failed on our side; the detail is generic and the cause is in our logs under the requestId."
sidebar:
  order: 170
---

**Status:** `500 Internal Server Error`

The service failed: the database was unreachable, or a bug. The body says nothing about the cause, by design ([Errors that tell an attacker nothing](../security/errors-that-tell-an-attacker-nothing.md)); the cause is recorded on the trace and in one log line with the `requestId`.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/internal-error",
  "title": "Internal Server Error",
  "status": 500,
  "detail": "Internal error, please try again or contact support",
  "code": "INTERNAL_ERROR",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Retry with backoff. If it persists, report the `requestId` to support.

**Retry?** Yes, with backoff. Retry a POST only with an `Idempotency-Key`, and expect a `412` on a retried PUT or PATCH whose first attempt landed.
