---
title: "Strict writes, tolerant reads"
summary: "Why each shape gets one strict schema for input and one tolerant schema for stored data, so that new rules never break reads of old rows."
sidebar:
  order: 50
---

**First attempt.** One schema for a course, used for requests and responses alike, with no
bounds: any number, any length.

```ts
credits: z.number().optional(),
previousCodes: z.array(z.string()),
```

A client can send `credits: -15`, and every transcript that includes the course loses credit. A
body of 50,000 previous codes fits under the 1 MB limit, and every one goes into the clash
query's `$in`. Tighten that one schema and the opposite breaks: legacy has written values
the new rule forbids, so `GET` answers 500 for courses that were fine yesterday.

**What we kept.** Two schemas per shape. The input schema carries the rules; the stored schema
reads what is there.

```ts
// packages/core/src/courses/schema.ts
export const COURSE_LIMITS = { text: 500, identifier: 100, previousCodes: 100 } as const;

export const CourseInput = z.object({
  title: z.string().max(COURSE_LIMITS.text).optional(),
  credits: z.number().nonnegative().optional(),
  previousCodes: z
    .array(z.string().max(COURSE_LIMITS.identifier))
    .max(COURSE_LIMITS.previousCodes)
    .default([]),
  assessments: z.array(AssessmentInput).default([]), // weight: 0 to 100
  // ...
});

/** What is stored: the input fields without the rules that bind only new input. */
export const Course = z.looseObject({
  ...CourseInput.shape,
  title: z.string().optional(),
  credits: z.number().optional(),
  previousCodes: z.array(z.string()).default([]),
  assessments: z.array(Assessment).default([]),
  // ...
});
```

The HTTP contract mirrors the pair (`CourseBody` and `CourseView`), so the published document
shows `minimum: 0` and `maxLength: 500` to client generators.

**Why.** The rules sit in the core, so the CLI and the web app meet them too. A PATCH lays its
changes over the stored course without re-checking it, so a legacy course with negative credits
still takes a title change. A PUT that sends the bad value back is refused, and the client must
correct it. A test table runs every such rule both ways: refused as input, read when stored.
[What changed from the legacy API](../case-study/legacy-parity.md) gives the query that counts
the stored courses a new rule affects, to run against production before release.
