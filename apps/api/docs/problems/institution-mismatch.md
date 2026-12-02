---
title: "INSTITUTION_MISMATCH"
summary: "A save would move a course to another institution, which is not allowed."
sidebar:
  order: 90
---

**Status:** `409 Conflict`

A course's institution is fixed once it exists. A PUT or PATCH whose `institutionId` differs from the stored one is refused, and nothing is written.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/institution-mismatch",
  "title": "Conflict",
  "status": 409,
  "detail": "Course 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f belongs to another institution",
  "code": "INSTITUTION_MISMATCH",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Send the course's own `institutionId`, as GET returned it. To have the course in another institution, create a new course there.

**Retry?** No.
