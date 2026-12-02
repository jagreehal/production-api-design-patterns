---
title: "IDEMPOTENCY_KEY_REUSED"
summary: "An Idempotency-Key was sent again with a different body."
sidebar:
  order: 140
---

**Status:** `422 Unprocessable Entity`

Keys last 24 hours and name one request. This key was already used, by the same user, with a different body, so the API will neither replay the first result nor create a new course.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/idempotency-key-reused",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "This Idempotency-Key was used for a different request",
  "code": "IDEMPOTENCY_KEY_REUSED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Generate a fresh key for each new course, and reuse a key only to retry the identical request. This usually means a client reuses one key across creates.

**Retry?** No. Send a new key if you mean a new course.
