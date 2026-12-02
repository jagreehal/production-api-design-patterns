---
title: "NOT_READY"
summary: "The readiness probe reports the instance cannot take traffic."
sidebar:
  order: 180
---

**Status:** `503 Service Unavailable`

Only `GET /ready` sends it: the database does not answer, or the instance is shutting down. It is for Kubernetes, which stops routing to the instance. The gateway never routes `/ready`, so an API client does not see this code.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/not-ready",
  "title": "Service Unavailable",
  "status": 503,
  "detail": "Not ready",
  "code": "NOT_READY",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Nothing, as an API client. An operator should look at the database connection or the rollout.

**Retry?** Kubernetes probes again on its own schedule.
