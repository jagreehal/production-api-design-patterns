---
title: "UNAUTHORIZED"
summary: "The request has no token, or one the API does not trust."
sidebar:
  order: 30
---

**Status:** `401 Unauthorized`

No token was sent (in `Authorization: Bearer`, or the legacy `token` header), or the token is expired, malformed or not signed by a key the API trusts. The response carries `WWW-Authenticate: Bearer realm="course-catalogue-api"`.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Authentication required",
  "code": "UNAUTHORIZED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Get a fresh token and send it as `Authorization: Bearer <token>`. Locally, `pnpm -s --filter @catalogue/api dev-token <institutionId>` prints one.

**Retry?** Once, with a new token. Retrying with the same token gets the same answer.
