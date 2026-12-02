---
title: "IDEMPOTENCY_KEY_IN_USE"
summary: "A request with this Idempotency-Key is still running."
sidebar:
  order: 130
---

**Status:** `409 Conflict`

You retried a create while the first request with the same key was still being processed. The API cannot yet tell you its result, and will not start a second create.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/idempotency-key-in-use",
  "title": "Conflict",
  "status": 409,
  "detail": "A request with this Idempotency-Key is in progress. Retry it shortly.",
  "code": "IDEMPOTENCY_KEY_IN_USE",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Wait briefly, then send the same request with the same key. Once the first finishes, the retry returns its result.

**Retry?** Yes, after a short backoff, with the same key and body.
