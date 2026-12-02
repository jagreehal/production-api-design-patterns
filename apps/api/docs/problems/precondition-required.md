---
title: "PRECONDITION_REQUIRED"
summary: "A PUT or PATCH arrived without If-Match, so the API cannot tell whether it would overwrite someone else's change, and nothing was written."
sidebar:
  order: 110
---

**Status:** `428 Precondition Required`

PUT and PATCH require `If-Match`: the `ETag` from your last read or save of the course. This request sent none, so the API cannot check that it is saving over the version you read. Nothing was written. The status is RFC 6585's, not a validation 400, so a client can tell "send the ETag" from "your body is wrong". A body that fails validation still answers `400 VALIDATION_FAILED` first.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/precondition-required",
  "title": "Precondition Required",
  "status": 428,
  "detail": "Send the ETag from your last read of this course as If-Match",
  "code": "PRECONDITION_REQUIRED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** GET the course, keep its `ETag` header, and send it as `If-Match` on the save, quotes included. See [Safe writes](../consumers/safe-writes.md).

**Retry?** Not as sent. Retry once the request carries `If-Match`.
