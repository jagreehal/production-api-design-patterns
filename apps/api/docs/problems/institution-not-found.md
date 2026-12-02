---
title: "INSTITUTION_NOT_FOUND"
summary: "A save names an institution that does not exist."
sidebar:
  order: 80
---

**Status:** `422 Unprocessable Entity`

The body's `institutionId` names no institution. The URL exists, so the answer is 422 (a field names something missing), not 404.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/institution-not-found",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "Institution 0193a1f0-2b3c-7d4e-8f5a-6b7c8d9e0f1a not found",
  "code": "INSTITUTION_NOT_FOUND",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Check `institutionId`. It is normally the institution your token names.

**Retry?** No.
