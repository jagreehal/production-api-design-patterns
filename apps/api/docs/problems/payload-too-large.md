---
title: "PAYLOAD_TOO_LARGE"
summary: "The request body is over the 1 MB limit."
sidebar:
  order: 150
---

**Status:** `413 Payload Too Large`

The body is larger than 1 MB. The gateway may refuse it first with its own limit; the service enforces the same limit as a backstop. No course comes near it.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/payload-too-large",
  "title": "Payload Too Large",
  "status": 413,
  "detail": "request entity too large",
  "code": "PAYLOAD_TOO_LARGE",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Check what you are sending. A body this large is almost always a bug, such as a list sent many times over.

**Retry?** No.
