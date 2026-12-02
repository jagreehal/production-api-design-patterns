---
title: 'Fundamentals (chapters 1–7)'
summary: How the courses API applies the book's first part, from capabilities and resources to data models and the OpenAPI document.
sidebar:
  order: 20
---

## 1. What API design is

**The book.** Design an API before you build it, and design every change too. An API serves its
users' needs and hides how the system works inside. Errors say what to do next. Security,
efficiency and compatibility are part of the design, not added after.

**This API.**
- Every error says what to do next. The 412's `detail` gives the recovery: read the course
  again, reapply the change, retry (`apps/api/src/http/errors.ts`). See
  [One error body](../http/one-error-body.md).
- `contract.test.ts` fails whenever the committed contract no longer matches the code
  ([Generate the OpenAPI document, then test it](../contract/generate-the-openapi-document-then-test-it.md)).
- Another institution's course answers 404
  ([Who sees what](../security/who-sees-what-404-403-and-402.md)).

## 2. Identifying capabilities

**The book.** List who uses the API and for what, and break each use case into steps: the normal
path first, then every way it can fail. Turn the steps into a few general-purpose operations.
Check where every input comes from, to catch missing steps. Don't mirror one consumer's screens,
and don't expose your storage.

**This API.**
- [Saving a course](../case-study/saving-a-course.md) works through every answer a save can give.
- The rules stay on the server: which identifier to use, the default credits, the total
  assessment weight, and writing the course, its history and its event together.
- [In the app](../case-study/in-the-app.md) maps the app's vocabulary onto the API's.
- The input check matters. An integration often holds a course code, not an id, so
  `GET /v1/courses?institutionId=&identifier=` finds the id
  ([Finding a course](../http/finding-a-course.md)). Without it, an id could only come from your
  own create.

**Departures.** No written list of use cases. The three consumers (the app, the CLI and API-key
integrations) are known.

## 3. Looking at operations as resources

**The book.** A resource is a business concept, and each operation acts on one resource. The
operation's main verb gives the action. Whether an outcome counts as success must not depend on
who is calling.

**This API.** Two resources, the courses collection and one course, with create, find, read,
replace and update. An incomplete course is a success that reports what is missing, not an error
only some clients would treat as one. See [Resources and methods](../http/resources-and-methods.md).

**Departures.** `institutionId` goes in the body, not in an `/institutions/{id}/courses`
path. Course ids are unique across all institutions, so the shorter path loses nothing.

## 4. Representing operations with HTTP

**The book.** Paths take the form `/courses` and `/courses/{id}`. POST answers 201 with a
`Location` header; GET, PUT and PATCH answer 200 with the resource. Ids go in the path,
representations in the body, modifiers in the query or standard headers. Any operation with input
can answer 400, any path parameter 404, and any operation 500.

**This API.** Paths, methods and statuses are as the book describes, and a create answers
`Location: /v1/courses/{id}`. Writes use the standard headers `If-Match`, `ETag` and
`Idempotency-Key`. Every error, including unknown routes and body-parser failures, has a
Problem Details body. See [Status codes that mean one thing](../http/status-codes-that-mean-one-thing.md).

**Departures.**
- Create documents 404 and 412, which it never sends. It shares one status table with replace
  (`errors.ts`), so the documented statuses cannot drift from the sent ones. The descriptions
  say "Not sent by create".
- Not a departure, but a choice the book leaves open: a missing `If-Match` answers
  428 Precondition Required, not a validation 400, so a client tells "send the ETag" from "your
  body is wrong". Legacy has no `If-Match`, so there was nothing to stay compatible with.

## 5. Modeling data

**The book.** Design the complete model first, then derive the others: creation without
server-managed fields, replacement the same as creation, modification with every field optional.
Use consistent names and portable types, leave out storage and UI leftovers, and list every
business error.

**This API.** The book's pattern exactly:
- `Course` is the complete model.
- `CourseInput` serves creation and replacement, with no id and no computed fields.
- `CourseChanges` is the partial modification model.
- Computed fields (`totalWeight`, `valid`, `validationErrors`) appear only in output.
- Assessment rows use `id`, like the course, not the database's own field name.
- `Problem.details` has a schema: `ValidationDetails` (`issues`) or `RejectionDetails`
  (`violations`).

**Departures.** `warnings` repeats `course.validationErrors`, and `prerequisites` keeps
fields beyond `courseId` (legacy rows carry `minimumGrade`), though never unsafe keys such as
`$`, dots or `__proto__`. These shapes come from data legacy wrote, and the view reads it back
as it is. See [Strict writes, tolerant reads](../security/strict-writes-tolerant-reads.md).
Tightening them means checking what legacy has stored first.

## 6. Describing operations with OpenAPI

**The book.** Prefer OpenAPI 3.1 or later. Generating the document from code is fine if the
implementation cannot drift from it unnoticed. Every operation and response needs a
human-readable description. Document request headers as parameters, and response headers such as
`Location` too.

**This API.**
- The document comes from the zod schemas that validate requests, and `contract.test.ts`
  catches drift.
- Every operation has an `operationId`, a summary, a description and a tag.
- Each response says what it means for that operation, such as
  `COURSE_CHANGED: the course was saved since your If-Match` (`SUCCESS` and `FAILURE` in
  `apps/api/src/http/openapi.ts`).
- `ETag`, `Location` and the `institutionid` request header are shared components
  (`withHeaders`). A 401 documents `WWW-Authenticate`.
- The security scheme is `bearerAuth`, and `servers` lists an https example host beside
  localhost.

See [Describe what a client needs](../contract/describe-what-a-client-needs.md).

## 7. JSON Schema in OpenAPI

**The book.** Put each model under `components.schemas` with a PascalCase name and reuse it with
`$ref`. Name derived models too. Use `required`, formats, patterns and ranges.

**This API.**
- Schemas are named after what they are: `Course`, `CourseInput`, `CourseChanges`,
  `Problem`, `IfMatch`. Left alone, the generator names a schema after the first route that
  uses it (`GetHealthNegativeResponse`), so request bodies take their names from their
  descriptions and other schemas from `.meta({ id })`.
- `withoutAliases` removes components that only point at another, and a contract test fails if
  a fallback name comes back.
- `required` lists are accurate, ids carry a pattern, and nullable fields use 3.1 type arrays.

**Departures.** The assessment and prerequisite rows are written out inline in each model. A
`.meta({ id: 'Assessment' })` would turn each into one `$ref`; it has not been worth it yet.
