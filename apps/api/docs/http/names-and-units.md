---
title: "Names and units"
summary: "How field names, ids, times and quantities are named and given units, so a client can guess a field correctly and never misread a number."
sidebar:
  order: 90
---

**First attempt.** Expose what the database stores: column names such as `institution_id`,
quantities as bare numbers.

```json
{ "id": "5b1e2c4a-7f3d-4e8a-9c21-0d6b8f4e2a17", "institution_id": "9f3d1a62-...", "assessments": [{ "weight": 0.4 }], "credits": 15 }
```

The course says `id` and its reference says `institution_id`. Nothing tells you whether `0.4` is a fraction or a
percentage, or what scheme `15` credits count in.

**What we kept.**

- A resource's own id is `id`; a reference is `<resource>Id` (`institutionId`, a prerequisite's
  `courseId`). Assessment rows use `id` too.
- Times are ISO 8601 strings in UTC (`createdAt`, `updatedAt`), never epoch numbers. The ETag
  is `updatedAt` in milliseconds, but clients treat it as opaque.
- An assessment's `weight` is a percentage of the final mark (`40`, not `0.4`), and a course's
  weights total 100. `credits` is a whole number, rounded on save. The contract says so, with
  examples.
- The API is called *Course Catalogue API*, after its domain.

**Why.** Consistent names let a client guess correctly. A number with no unit gets misread
eventually, and on a transcript that costs a student marks.
