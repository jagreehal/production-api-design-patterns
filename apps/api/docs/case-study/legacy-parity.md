---
title: "What changed from the legacy API"
summary: "Which legacy behaviours /v1 keeps, checked against the legacy app's own tests, and where it answers differently on purpose."
sidebar:
  order: 50
---

The legacy admin app (Node) saves courses through save hooks on its course model. Its tests are
the record of what API clients rely on: the course model's integration tests for the rules and
the course routes' integration tests for the routes. This page goes through them.

## Rules: the same

Every rule the legacy model tests check, `/v1` checks the same way, with the legacy message:

| Legacy test | In `/v1` |
| --- | --- |
| should save course with minimal data | 201, saved incomplete |
| should reject course with no institutionId / invalid institutionId | 400 for a malformed id, 422 `INSTITUTION_NOT_FOUND` for an unknown one |
| should reject course with duplicate code in another course | 422 `DUPLICATE_CODE` |
| should accept duplicate code in another course for another institution | 201 |
| should reject duplicate code in the previous codes of another course | 422 `CODE_MATCHES_PREVIOUS_CODE` |
| should reject duplicate previous code in the previous codes of another course | 422 `DUPLICATE_PREVIOUS_CODE` |
| should reject using externalCode if institution feature is not enabled | 422 `EXTERNAL_CODE_NOT_ALLOWED` |
| should reject duplicate externalCode in another course | 422 `DUPLICATE_EXTERNAL_CODE` |
| should reset externalCode / code when switching | the same; see [identifiers](./identifiers.md) |
| should add validation errors for missing fields | the same messages in `validationErrors`, and in `warnings` with a code each |

One thing is fixed rather than kept. A legacy save that fails a rule can leave its history
patch written (the hooks write in steps); `/v1` checks every rule before the one transaction,
so a refused save writes nothing.

## Routes: where `/v1` answers differently

**The legacy PUT is `/v1`'s PATCH.** The legacy PUT updates the fields it is sent and keeps
the rest ("should update with passed values only", "should not update any fields it isn't
passed"). In `/v1` that is `PATCH /v1/courses/{id}` (`updateCourse`): a field left out keeps its
stored value, lists included. `/v1`'s `PUT` (`replaceCourse`) is a full replace: a field left
out is cleared, as HTTP defines PUT. An API client moving from the legacy PUT should switch to
PATCH, or send the whole course on PUT. Both need `If-Match`; see the next point.

**Saves need `If-Match`; legacy saves never checked.** The legacy API has no concurrency
control: two people who load the same course and both save each succeed, and the second
silently overwrites the first, with no error to either. `/v1` refuses that. `GET` and every
save return an `ETag` header, and `PUT` and `PATCH` must send it back as `If-Match`:

| Request | Legacy | `/v1` |
| --- | --- | --- |
| Save without `If-Match` | saved | `428 PRECONDITION_REQUIRED`, nothing written |
| Save after someone else saved | saved, overwriting their change | `412 COURSE_CHANGED`, nothing written |

A legacy edit counts: every legacy API write moves the course's `updatedAt`, which the ETag is
built from, so a `/v1` save made from a read older than a legacy edit is refused too. One-off
scripts that update rows without setting `updated_at` do not move it, so their edits can still be
overwritten. To move an integration over: read the course, keep its `ETag`, send it as
`If-Match`, and on `412` read the course again, reapply the change and save. See
[Concurrency and retries](./saving-a-course.md#concurrency-and-retries).

**An institution locked for non-payment answers 402, as in legacy.** Legacy signs the
institution's `lockedForNonPayment` into the token and answers `402` on every route except
users, invoices and institutions. `/v1` serves none of those, so every `/v1` route answers
`402 PAYMENT_REQUIRED`.

**Negative credits, odd weights, unsafe keys and over-long values are refused.** Legacy accepts
negative `credits`, an assessment `weight` outside 0-100, prerequisite rows with any field
names, and text of any length. `/v1` answers `400 VALIDATION_FAILED` for negative credits, a
weight outside 0-100, a prerequisite field name that starts with `$`, contains a dot or is
`__proto__` (at any depth), a `title` or `department` over 500 characters, more than 100
`previousCodes`, or a previous code over 100 characters. A course legacy stored that way still
reads, and a PATCH that leaves those fields out still saves. A PUT that sends them back is
refused, so correct the value first. Before releasing these rules, run this against production to count the
courses they affect:

```sql
select count(*) from courses c
where c.credits < 0
   or cardinality(c.previous_codes) > 100
   or char_length(c.title) > 500
   or char_length(c.department) > 500
   or exists (select 1 from course_assessments a
              where a.course_id = c.id and (a.weight < 0 or a.weight > 100));
```

**Another institution's id is refused, not ignored.** Legacy "should not update institutionId"
sends a different `institutionId` and gets 200 with the old one kept. `/v1` answers
`409 INSTITUTION_MISMATCH` and writes nothing.

**Enrolment and room bookings are not in the contract.** Legacy courses carry
`enrolledCount` and `roomBookings`, which the app shows on the Overview tab. A `/v1` save (PUT
or PATCH) keeps them on the stored course, but an API client cannot set them, and `GET` does
not return them.

**Permissions.** `/v1` verifies the same HS256 token legacy signs and ports the legacy access
check for the catalogue (`packages/core/src/courses/access.ts`). Edit users and institution
admins write; View and Approval users read; students and users of other institutions see
nothing. One deliberate difference: legacy answers 403 for another institution's course, `/v1`
answers 404, so a caller cannot tell a course exists.

**The `institutionid` header works as in legacy.** An API key that covers several institutions
gets a token with no institution, and the integration names one per request with
`institutionid`. `/v1` accepts it only when the token names no institution and the institution
is in the user's `institutionIds`, and takes that institution's rights from the user's record.

**The course list:** `GET /v1/courses` lists an institution's courses a page at a time
(`limit`, up to 100; follow `next` with `cursor` until it is null). It filters by `identifier`
(code, previous code or external code) and by `valid` (`valid=false` is the Drafts list), and
has no other filters.

**Not in `/v1`:** the list's other filters; DELETE; the spreadsheet import; export.

## The restricted-user check

The legacy app can report which assessment rows a save changed, so a user restricted to part
of the catalogue can be stopped from changing them. `/v1` has no restricted users yet, so it
has no such check.
