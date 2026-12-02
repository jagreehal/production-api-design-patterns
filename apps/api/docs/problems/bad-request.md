---
title: "BAD_REQUEST"
summary: "The request body is not valid JSON."
sidebar:
  order: 10
---

**Status:** `400 Bad Request`

The body could not be parsed as JSON: a missing quote, a trailing comma, a truncated upload. The API answers before any route runs. The detail is fixed and never quotes your body back.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/bad-request",
  "title": "Bad Request",
  "status": 400,
  "detail": "The body is not valid JSON",
  "code": "BAD_REQUEST",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Fix how the body is serialised. Use `JSON.stringify` rather than building JSON by hand.

**Retry?** No. The same body fails the same way.
