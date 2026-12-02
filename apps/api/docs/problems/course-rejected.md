---
title: "COURSE_REJECTED"
summary: "The course breaks one or more hard rules, each listed in details.violations, and nothing was saved."
sidebar:
  order: 120
---

**Status:** `422 Unprocessable Entity`

The request is well-formed, but the course breaks a hard rule: a code that clashes with another course, assessment weights that do not total 100, a prerequisite that is not valid. Every rule is checked before anything is written, so `details.violations` lists them all at once. A clash names the other course in `courseId`.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/course-rejected",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "The code 'CS101' matches the code on course: 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f",
  "code": "COURSE_REJECTED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69",
  "details": {
    "violations": [
      {
        "code": "DUPLICATE_CODE",
        "message": "The code 'CS101' matches the code on course: 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f",
        "courseId": "0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f"
      }
    ]
  }
}
```

**What to do.** Show each violation to the person editing the course; branch on `violations[].code`, and treat an unknown code as a generic rule failure. Soft rules (a missing title, say) never land here: they save with `valid: false` and a warning ([Incomplete courses save; broken rules refuse](../http/incomplete-courses-save-broken-rules-refuse.md)).

**Retry?** No. Change the data first.
