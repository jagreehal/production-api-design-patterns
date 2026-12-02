---
title: "NOT_FOUND"
summary: "No such course for this caller, or no such route."
sidebar:
  order: 60
---

**Status:** `404 Not Found`

The course does not exist, or it belongs to an institution the caller has no rights to read. Both answer alike, so ids cannot be probed. A path no route serves also answers 404, with a detail such as `Can not GET /v1/course`.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/not-found",
  "title": "Not Found",
  "status": 404,
  "detail": "Course 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f not found",
  "code": "NOT_FOUND",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Check the id and the token. To find a course by its code, search `GET /v1/courses?identifier=` ([Lists and paging](../consumers/lists-and-paging.md)).

**Retry?** No.
