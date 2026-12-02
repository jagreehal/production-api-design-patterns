---
title: "Describe what a client needs"
summary: "How post-processing the generated document gives every status, schema and header a real name and description, so its readers learn what a client must do."
sidebar:
  order: 20
---

**First attempt.** Take the generator's output as it comes. A generated document is only as good
as what you feed the generator, and the raw output looks like this:

```json
"422": { "description": "POST /v1/courses Negative response 422",
         "content": { "application/json": { "schema": { "$ref": "#/components/schemas/GetHealthNegativeResponse" } } } }
```

Every course error pointed at a schema named after the health check, because the generator names a
schema after the first route that uses it. The `ETag` header, the one thing a client must chain
from a read to a write, appeared nowhere.

**What we kept.** `apps/api/src/http/openapi.ts` post-processes the document:

- Each status gets a description that names its codes and meaning, per operation where the
  meaning differs (`412: COURSE_CHANGED: the course was saved since your If-Match; nothing was
  written`).
- Schemas carry real names (`Problem`, `CourseInput`, `CourseChanges`, `IfMatch`), and the generator's
  duplicate components disappear.
- Shared header components: `ETag` on every course response, `Location` on 201, `Retry-After` on
  the gateway's 429, `WWW-Authenticate` on 401, and the `institutionid` and `If-None-Match`
  request headers.
- The security scheme is `bearerAuth` (the generator called it `HTTP_1`), `servers` lists an
  https host, and PATCH documents `application/merge-patch+json`.
- Fields and headers carry examples.

Contract tests pin each of these, including one that fails if a generator fallback name such as
`GetHealthNegativeResponse` comes back. Spectral cannot read OpenAPI 3.2, so the general checks a
linter would make (named schemes, an https server, a description and operationId on every
operation, every 4xx and 5xx as `application/problem+json`) are tests in `contract.test.ts` too.

**Why.** Client generators, API portals and AI agents read this document, and they learn exactly
what it says. A response called "Negative response 422" teaches them nothing.
