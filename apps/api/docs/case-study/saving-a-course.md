---
title: "Saving a course"
summary: "What POST, PUT and PATCH do to a course, how a replace differs from an update, and what every answer a save can give means."
sidebar:
  order: 30
---

There are three ways to save a course:

| Request | Operation | A field the body leaves out |
| --- | --- | --- |
| `POST /v1/courses` | `createCourse` | takes its default (lists empty), or the institution's default for `credits` |
| `PUT /v1/courses/{id}` | `replaceCourse` | is **cleared**: send the whole course, as `GET` returned it |
| `PATCH /v1/courses/{id}` | `updateCourse` | **keeps** its stored value, lists included |

A list that a PATCH does send replaces the stored list whole, so send every previous code you
want, not just the new one. `null` clears a nullable field (`code`, `externalCode`).
Fields `/v1` does not expose (`enrolledCount`, `roomBookings`) are kept by every save. PUT and
PATCH require `If-Match` with the ETag from your last read.

Every rule runs before anything is written. When the rules pass, the course, its history
entry and a `course.saved` event are written in one transaction, so either all three exist
or none do.

## The save, step by step

This chart is generated from `saveCourse` itself (`packages/core/src/courses/save-course.ts`) by
awaitly-analyze, so it shows the workflow that runs, not a drawing of it. `pnpm contracts`
regenerates it, and `contract.test.ts` fails when it is stale. Press next to follow a save
that succeeds, or click an event to take another path.

<auto-visualizer id="save-flow" src="/machines/save-course.json" colors='{"done":"green","failed":"red"}' caption="saveCourse, generated from its source: each step, and the errors that end it" walkthrough='[{"event":{"type":"xstate.done.actor","actorId":"findReplay"},"note":"findReplay: a POST with an Idempotency-Key that was already saved returns the first course here. It fails with IdempotencyKeyReused (422) when the key was used for a different body."},{"event":{"type":"xstate.done.actor","actorId":"loadContext"},"note":"loadContext: the stored course and the institution load together. It fails with CourseNotFound (404, PUT only), InstitutionMismatch (409), InstitutionNotFound (422) or CourseForbidden (403)."},{"event":{"type":"xstate.done.actor","actorId":"checkHardRules"},"note":"Between the steps, plain code lays the body over the stored course, runs the soft rules and works out derived fields. checkHardRules then fails with CourseRejected (422) on a clash or a broken assessment or prerequisite."},{"event":{"type":"xstate.done.actor","actorId":"persist"},"note":"persist: course, history entry and course.saved event in one transaction. 201 for a new course, 200 for a replace. A database failure is 500 and writes nothing."}]'></auto-visualizer>

Before the workflow runs, the HTTP layer answers 401 when no user is named, 400 when the
body is not a course, and 428 when a PUT or PATCH has no `If-Match`. Each error the workflow ends with maps to one answer below.

## Answers

| Status | `code` | Meaning | Written |
| --- | --- | --- | --- |
| 201 | | Created | course, history, event |
| 200 | | Replaced (PUT) or updated (PATCH) | course, history (if anything changed), event |
| 400 | `VALIDATION_FAILED` | The body is not a course: `details.issues` names each field | nothing |
| 401 | `UNAUTHORIZED` | No user | nothing |
| 403 | `FORBIDDEN` | The caller cannot edit this institution's catalogue (View or Approval rights) | nothing |
| 404 | `NOT_FOUND` | No course with that id, or one of another institution | nothing |
| 409 | `INSTITUTION_MISMATCH` | The course belongs to another institution | nothing |
| 422 | `COURSE_REJECTED` | A hard rule failed: `details.violations` lists each one | nothing |
| 409 | `IDEMPOTENCY_KEY_IN_USE` | A create with this `Idempotency-Key` is still in progress; retry shortly | nothing |
| 412 | `COURSE_CHANGED` | The course was saved since the `If-Match` ETag was read, or `If-Match` was a weak ETag (`W/"..."`), which never matches | nothing |
| 428 | `PRECONDITION_REQUIRED` | A PUT or PATCH without `If-Match` | nothing |
| 422 | `INSTITUTION_NOT_FOUND` | The `institutionId` names no institution | nothing |
| 422 | `IDEMPOTENCY_KEY_REUSED` | The `Idempotency-Key` was used for a different body | nothing |

Every error body is RFC 9457 Problem Details (`application/problem+json`): `type`, `title`,
`status` and a human `detail`, plus the `code` above and a `requestId`. Quote the `requestId` to
support. A body that is not valid JSON answers 400 `BAD_REQUEST`.

The legacy API's PUT keeps the fields it is not sent, which is what `/v1`'s PATCH does; see
[What changed from the legacy API](./legacy-parity.md).

## Concurrency and retries

Two different headers protect two different things:

| Header | On | Protects against |
| --- | --- | --- |
| `If-Match` | PUT, PATCH (required) | **Lost updates**: saving over a change someone else made after you read the course |
| `Idempotency-Key` | POST (optional) | **Duplicate creates**: a retried POST making a second course |

**Saving safely.** Read the course and keep the `ETag` header from the response. Send it as
`If-Match` with your PUT or PATCH. A successful save returns the new `ETag`; use that one for
your next save. If the course was saved since your read, by anyone through `/v1` or the legacy
app, the save answers `412 COURSE_CHANGED` and writes nothing: read the course again, reapply
your change, and save with the new ETag.

**Retrying a save after a timeout.** If a PUT or PATCH timed out, it may have been saved
anyway. Retrying it with the same `If-Match` then answers `412`, because your own save moved
the ETag. Treat a 412 on a retry as "check, don't fail": read the course, and if your change
is already there, you are done; otherwise reapply it with the new ETag.

**Retrying a create.** Send a fresh `Idempotency-Key` (a UUID) with each new course. A retry
with the same key and body returns the first course instead of creating another; the same
key with a different body answers `422 IDEMPOTENCY_KEY_REUSED`, and a retry while the first
request is still running answers `409 IDEMPOTENCY_KEY_IN_USE`. Keys last 24 hours.

## Soft rules save anyway

Incomplete saves, broken rules refuse. A course can be saved while incomplete, as a draft. These
rules mark it `valid: false` and appear in the response's `warnings`, each as
`{ code, message }`; the course is still written:

| `code` | Message | Rule |
| --- | --- | --- |
| `CODE_REQUIRED` | A course code is required | A course needs a code, unless it uses an external code |
| `EXTERNAL_CODE_REQUIRED` | An external code is required | A course that uses an external code needs one |
| `TITLE_REQUIRED` | A title is required | |
| `ASSESSMENT_REQUIRED` | At least one assessment is required | Training providers' courses do not need one |

So a draft with no assessments saves, with `valid: false`; assessments whose weights total 90
are refused with a 422 (see below).

The course stores only the legacy messages, in `validationErrors`, and the API works out each
code from its message. A message it does not recognise is `OTHER`.

## Hard rules refuse the save

Each violation in a 422 has a `code` and the message the legacy API used:

| `code` | Rule |
| --- | --- |
| `EXTERNAL_CODE_NOT_ALLOWED` | The institution does not have external codes switched on |
| `DUPLICATE_EXTERNAL_CODE` | Another course of the institution has the external code |
| `DUPLICATE_CODE` | Another course of the institution has the code |
| `CODE_MATCHES_PREVIOUS_CODE` | Another course of the institution has the code as a previous code |
| `DUPLICATE_PREVIOUS_CODE` | Another course of the institution has the previous code |
| `PREVIOUS_CODE_MATCHES_CODE` | Another course of the institution has the previous code as its code |
| `DUPLICATE_ASSESSMENT` | Two assessments share a name (case is ignored) |
| `INVALID_ASSESSMENT` | An assessment lacks a name or a weight |
| `INVALID_PREREQUISITE` | A prerequisite names no course, a course that does not exist, or this course itself |
| `DUPLICATE_PREREQUISITE` | A course is listed twice as a prerequisite |
| `WEIGHTS_MUST_TOTAL_100` | The assessment weights do not total 100 (a course with no assessments is a draft, not refused) |

Codes are unique per institution, not across the platform. Identifier rules report together;
of the assessment and prerequisite rules, only the first failure is reported, as in the legacy
API.

## What the API works out for you

- the `code`, with separators removed and upper-cased (`cs-101` becomes `CS101`)
- `previousCodes`, normalised the same way, with duplicates dropped
- `credits`, rounded to a whole number
- `totalWeight`, the sum of the assessment weights, to 2 places
- for a new course sent without credits, the institution's default credits
