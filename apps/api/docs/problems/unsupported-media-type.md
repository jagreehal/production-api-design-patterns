---
title: "UNSUPPORTED_MEDIA_TYPE"
summary: "A write was sent with a body that is not JSON."
sidebar:
  order: 160
---

**Status:** `415 Unsupported Media Type`

POST, PUT and PATCH take `application/json` (and `application/merge-patch+json` on PATCH). Any other `Content-Type`, or none, is refused, so a form-encoded body cannot be silently read as empty.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/unsupported-media-type",
  "title": "Unsupported Media Type",
  "status": 415,
  "detail": "Send the body as application/json",
  "code": "UNSUPPORTED_MEDIA_TYPE",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Set `Content-Type: application/json` and send JSON.

**Retry?** No. Fix the header first.
