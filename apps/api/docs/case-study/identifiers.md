---
title: "Course codes, external codes and previous codes"
summary: "How a course is identified, when two courses clash, and what switching between a code and an external code clears."
sidebar:
  order: 40
---

Timetables, transcripts and other systems find a course by identifier, so identifiers are
where most refused saves come from. Every identifier is unique within an institution, never
across the platform: two institutions may hold the same course code.

To find a course's id from an identifier, call `GET /v1/courses?institutionId=<institution>&identifier=<value>`.
The value matches a code or a previous code with or without separators and in any case
(`cs-101` finds `CS101`), and matches an external code exactly. Because identifiers are
unique within an institution, one course usually matches. A course saved with a clash before
the rules existed can make it more, oldest first. The answer is a page, `{ courses, next }`: it
is complete once `next` is null. `institutionId` may be left out for the caller's own
institution.

## One identifier at a time

A course is identified by its `code`, or, for an institution with the external code feature,
by its `externalCode`: an exam board's or a national register's code. `useExternalCode` picks
which, and a save clears the other. Click the events to switch:

<auto-visualizer id="identifier-mode" caption="What useExternalCode keeps and clears on each save" colors='{"refused":"orange"}' walkthrough='[{"event":"USE_EXTERNAL_CODE","note":"The institution has the feature: the save keeps externalCode and sets code to null."},{"event":"USE_CODE","note":"Back to a course code: externalCode becomes null. The old code is gone, so send it again."}]'>
<script type="application/json">
{"id":"identifiers","initial":"usingCode","states":{
"usingCode":{"description":"code kept; externalCode set to null","on":{"USE_EXTERNAL_CODE":{"target":"usingExternalCode"},"FEATURE_OFF":{"target":"refused"}}},
"usingExternalCode":{"description":"externalCode kept; code set to null","on":{"USE_CODE":{"target":"usingCode"}}},
"refused":{"type":"final","description":"422 EXTERNAL_CODE_NOT_ALLOWED: nothing written"}}}
</script>
</auto-visualizer>

The legacy admin app behaves the same way; its tests "should reset externalCode when switching
from externalCode to code" and "should reset code when switching from code to externalCode"
are the reference.

A missing identifier never refuses a save: it adds `A course code is required` (or `An external
code is required`) to `validationErrors` and the course saves as incomplete.

## Previous codes

`previousCodes` are the codes a course had before a renumbering, so old transcripts and
timetables still find it. They are normalised like `code`, and duplicates within one course
are dropped on save.

## When two courses clash

Before writing, the API looks for other courses of the same institution holding any of this
course's identifiers. Each clash is a violation in a `422 COURSE_REJECTED`, all reported
together and naming the other course's id:

| This course's | Matches another course's | `code` |
| --- | --- | --- |
| code | code | `DUPLICATE_CODE` |
| code | previous code | `CODE_MATCHES_PREVIOUS_CODE` |
| previous code | previous code | `DUPLICATE_PREVIOUS_CODE` |
| previous code | code | `PREVIOUS_CODE_MATCHES_CODE` |
| external code | external code | `DUPLICATE_EXTERNAL_CODE` |

Codes are compared after normalising: separators are removed and letters upper-cased, so
`cs-101`, `CS 101` and `CS101` all clash. External codes are compared as sent.

If another save takes the same code or external code between these checks and the write, the
database's unique index refuses the write. The API answers the same `422 COURSE_REJECTED` with
`DUPLICATE_CODE` ("Another course took this code while this one saved"); read the course again
and retry.

## Data the legacy app let in

The legacy spreadsheet import writes straight to the table and skips these checks. The
database refuses two identical codes (or external codes) in one institution outright, but it
cannot see a code that is another course's previous code, so some institutions hold such a
pair. Such a course cannot be saved through `/v1` until one of the two changes.
`pnpm --filter @catalogue/core seed previous-code-clash-incident --allow-invalid` reproduces it
locally; see [Starting from a known state](../code/known-state.md).
