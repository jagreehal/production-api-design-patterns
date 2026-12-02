---
title: "METHOD_NOT_ALLOWED"
summary: "The path exists, but not with this HTTP method."
sidebar:
  order: 70
---

**Status:** `405 Method Not Allowed`

The route exists but does not take this method, for example `DELETE /v1/courses/{id}`. The `Allow` header lists the methods it does take.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/method-not-allowed",
  "title": "Method Not Allowed",
  "status": 405,
  "detail": "DELETE is not allowed",
  "code": "METHOD_NOT_ALLOWED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Use a method from `Allow`. [Resources and methods](../http/resources-and-methods.md) lists what each one does.

**Retry?** No.
