---
title: "A boundary between HTTP and the domain"
summary: "Why the API publishes its own request and response schemas and maps to and from the core's types, so internal fields never leak and core refactors do not break clients."
sidebar:
  order: 80
---

**First attempt.** The routes accept and return the core's own `Course` schema.

You then publish every internal field (`enrolledCount`, `roomBookings`) and the core's own types
(`Date` objects for times). Each core refactor becomes a breaking change for clients.

**What we kept.** `apps/api/src/http/course-contract.ts` holds the public schemas and the two
mappings.

```ts
/** core course to HTTP view: parsing drops every field the view does not name. */
export const toCourseView = (course: Course): CourseView =>
  CourseView.parse({
    ...course,
    createdAt: StoredDate.safeParse(course['createdAt']).data?.toISOString(),
    updatedAt: StoredDate.safeParse(course['updatedAt']).data?.toISOString(),
  });
```

**Why.** A field reaches clients only when someone adds it to this file, and the contract test
fails when the published document moves. The response schema lists its fields, so it acts as an
allow-list. The view tolerates data legacy wrote (negative `credits`, an assessment `weight` outside 0-100,
a title over the limit). The request schema refuses those values, so a client can read an old
course but cannot write a bad one.
