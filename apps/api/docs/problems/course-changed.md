---
title: "COURSE_CHANGED"
summary: "The course was saved since the read your If-Match came from, so nothing was written."
sidebar:
  order: 100
---

**Status:** `412 Precondition Failed`

Your `If-Match` is not the course's current `ETag`: someone saved it since you read it (through `/v1` or the legacy app), or you sent a weak ETag (`W/"..."`), which never matches. Nothing was written.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/course-changed",
  "title": "Precondition Failed",
  "status": 412,
  "detail": "Course 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f changed since you read it. Fetch it again, then retry.",
  "code": "COURSE_CHANGED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** GET the course, reapply your change to the fresh copy, and save with the new `ETag`. Do not resend the old body: that would overwrite the other change. See [Safe writes](../consumers/safe-writes.md).

**Retry?** Not as sent. Retry after a fresh read. If your own earlier attempt timed out, this may mean it succeeded: check before reapplying.
