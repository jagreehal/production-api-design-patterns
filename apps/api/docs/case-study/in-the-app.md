---
title: "Courses in the admin app"
summary: "How each part of a course in the legacy admin app maps onto a /v1 field, so a support question and an API body can be read side by side."
sidebar:
  order: 20
---

Registrars edit courses in the legacy admin app, which explains them in its own words. This
page maps those words onto `/v1` fields, so a support question and an API body can be read
side by side.

A course is one unit of teaching an institution offers: a module, a class, a training
session. Programmes (degrees, diplomas) are not separate records here; a course names the
programmes it counts towards.

## Overview tab: the headline details

| In the app | API field | Notes |
| --- | --- | --- |
| Title | `title` | Missing makes the course incomplete |
| Department | `department` | As it should read on transcripts |
| Level | `level` | Undergraduate, Postgraduate, A-level... |
| Course code | `code` | Separators are removed and letters upper-cased on save. Missing makes the course incomplete |
| Credits | `credits` | Rounded to a whole number. A new course without credits takes the institution's default |
| Programmes | `programmes` | Duplicates are dropped on save |
| Enrolled | not in `/v1` | Kept by every save, never returned. See [What changed from the legacy API](./legacy-parity.md) |
| Room bookings | not in `/v1` | The same |

Institutions with the external code feature identify courses by `externalCode` instead of a
course code; see [Course codes, external codes and previous codes](./identifiers.md).

## Previous codes tab

`previousCodes` holds the codes a course had before it was renumbered, so old transcripts
still find it. A previous code another course of the institution already holds stops the
course saving, which the API returns as `422 COURSE_REJECTED` with `DUPLICATE_PREVIOUS_CODE`
(or `PREVIOUS_CODE_MATCHES_CODE` when it is that course's current code).

## Assessments tab

Each row is one assessed component with its weight: the share of the final mark, as a
percentage.

| In the app | API field |
| --- | --- |
| Assessment rows | `assessments[]`: `name`, `weight` |
| Total weight | `totalWeight`, worked out by the API |

The weights must total 100 (`WEIGHTS_MUST_TOTAL_100`); a weight of 0 is allowed, for a
formative assessment. An assessment name may appear only once per course, ignoring case
(`DUPLICATE_ASSESSMENT`).

## Prerequisites tab

`prerequisites[]` lists the courses a student must pass first, each as `{ courseId }`. A
prerequisite must be a course that exists, a course cannot be its own prerequisite, and each
may be listed once. Rows the legacy app wrote
can carry more fields (`minimumGrade`...); `/v1` keeps them as sent.

## "Draft" is `valid: false`

The app's Drafts filter lists courses whose `valid` is `false` (in `/v1`,
`GET /v1/courses?valid=false`, followed page by page until `next` is null), and the course page shows
`validationErrors`. Incomplete courses cannot be timetabled. The course rules are the soft
rules in [Saving a course](./saving-a-course.md#soft-rules-save-anyway): a course code
(or external code), a title, and at least one assessment, which training providers' courses
do not need.

## Other ways courses arrive

The app also creates courses from its spreadsheet import. That goes through the legacy app
today, not `/v1`, and writes straight to the table without the rules; see
[Data the legacy app let in](./identifiers.md#data-the-legacy-app-let-in).

`/v1` has no delete.
