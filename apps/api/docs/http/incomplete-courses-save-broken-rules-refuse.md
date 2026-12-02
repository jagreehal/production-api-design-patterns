---
title: "Incomplete courses save; broken rules refuse"
summary: "How soft rules save an incomplete course with coded warnings while hard rules refuse the save with 422 and write nothing."
sidebar:
  order: 50
---

**First attempt.** Refuse any course that is missing something.

Registrars enter courses in stages: the title today, the code and the assessments once the
curriculum committee signs them off. A refusal forces them to invent placeholder data, and
placeholders end up on transcripts.

**What we kept.** Two kinds of rule.

- **Soft rules** (no course code, no title, no assessments outside a training provider) save the
  course with `valid: false` and list each rule in `warnings`, each with a code:

  ```json
  {
    "course": { "valid": false, "validationErrors": ["A title is required"] },
    "warnings": [{ "code": "TITLE_REQUIRED", "message": "A title is required" }]
  }
  ```

- **Hard rules** (a duplicate course code, assessment weights totalling 90) refuse the save with
  `422 COURSE_REJECTED`, list each violation, and write nothing. The API checks every hard rule before it writes, so a
  refused save has no side effects.

**Why.** An incomplete course is a valid state of the business, so saving it is a success. A
`warnings: string[]` would force clients to compare legacy message text to react to "no course
code"; codes fix that, and an object can grow fields without a new version.
`course.validationErrors`
keeps legacy's strings because legacy reads that field.
