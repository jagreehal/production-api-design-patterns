---
title: "Uniqueness: lookups explain, constraints guarantee"
summary: "Why every uniqueness rule needs a lookup for a clear error and a database constraint for the guarantee, and how to close the gap where a unique index cannot reach."
sidebar:
  order: 20
---

> **Status: partly built.** Codes and external codes have unique indexes. Previous codes are
> checked by a lookup only; the `course_identifiers` table below is a proposal.

## The principle

**Lookups give a clear error. Constraints give the guarantee.** Keep the lookup so the user
gets legacy's wording (`DUPLICATE_CODE`, `CODE_MATCHES_PREVIOUS_CODE`...). Back it with a database
constraint, and map a constraint violation (Postgres's `unique_violation`, `23505`) to the same
error.

A [data contract](./data-contract.md) **measures** bad data after it is written. A
constraint **prevents** it from being written. The shared `courses` table needs both, for
different jobs.

This service follows the principle here:

| Rule | Lookup | Constraint |
| --- | --- | --- |
| A retried `POST` returns the first course | `findIdempotency` | primary key (`<userId>:<key>`) on `idempotency_keys`; a concurrent retry finds the key taken and its transaction aborts |
| No lost updates | the `If-Match` check | the version is re-checked inside the transaction |
| A code or external code belongs to one course per institution | `findClashes` | partial unique indexes on `(institution_id, code)` and `(institution_id, external_code)` |
| A prerequisite names a stored course | `findClashes` returns missing prerequisites (`INVALID_PREREQUISITE`) | foreign key on `course_prerequisites` |
| A code is not another course's previous code, nor a previous code another's | `findClashes` | **none** |

## The gap

`saveCourse` looks for clashes, then writes in a separate step:

```ts
// packages/core/src/courses/save-course.ts
const clashes = await deps.findClashes({ course: args.course }); // lookup
const violations = hardViolations(args.course, args.institution, clashes.value);
// ...
const outcome = await deps.writeCourse(write); // transaction
```

The rules check everything first and report every identifier violation together. Two
saves of *different* courses with the same code can interleave like this:

```text
save A (course 1, code X)         save B (course 2, code X)
findClashes → none
                                  findClashes → none
writeCourse → commit
                                  writeCourse → unique index refuses  ← 422 DUPLICATE_CODE
```

The unique index is the backstop: `writeCourse` reports the violation as a `conflict`, and
`saveCourse` turns it into `422 COURSE_REJECTED` with `DUPLICATE_CODE` ("Another course took
this code while this one saved"), not a 500.

Previous codes have no such backstop. If save A sets code X and save B adds X to another
course's previous codes, both commit. Moving `findClashes` inside the transaction wouldn't fix
it: under Postgres's default isolation A and B write different rows, so neither sees a conflict
(write skew). Only a constraint both writes hit can stop it.

Legacy has the same gap, and also a spreadsheet import that skips the check entirely. The
`previous-code-clash-incident` seed scenario reproduces what they leave behind:

```sh
pnpm --filter @catalogue/core seed previous-code-clash-incident --allow-invalid
```

## Why the indexes on `courses` cannot cover previous codes

```sql
create unique index courses_institution_code_key on courses (institution_id, code)
  where code is not null;
```

1. **Uniqueness spans columns.** The rule covers code against code, code against previous code,
   previous code against previous code, and the external code (see [Course codes, external codes and previous codes](../case-study/identifiers.md)).
   A unique index compares one column across rows. No index can say "this code is in another
   row's `previous_codes` array".
2. **Legacy writes to the same table.** Any constraint binds legacy too: its import fails on a
   duplicate code, and the legacy team has to know that this is deliberate.
3. **Courses with no code** (`null`) are left out by the partial index, so they never clash
   with each other.

## Proposal: a `course_identifiers` table

This is the same pattern as `idempotency_keys`: one row per identifier a course holds, keyed
so that a second holder can't be inserted.

```sql
create table course_identifiers (
  key       text primary key, -- '<institutionId>:<identifier>'
  course_id uuid not null references courses (id) on delete cascade,
  kind      text not null     -- 'code' | 'previousCode' | 'externalCode'
);
```

- **The key is the constraint.** `key` is unique, so the code-against-previous-code case is
  covered: a code and a previous code with the same value produce the same key.
- **Keys use the normalised value**, matching today's rule that codes are stored upper case
  with separators stripped (`cs-101` and `CS101` clash). If that normalisation ever changes,
  it changes here and in `rules.ts` together.
- **Written in the save's transaction.** Delete the rows for identifiers the course dropped,
  insert the rows for ones it gained, then write the course. A clash is a unique violation on
  insert, which aborts the transaction, so nothing is written.
- **The lookup stays.** `findClashes` still runs first and returns legacy's exact error in
  the common case. A unique violation on `course_identifiers` only happens in a race, and it
  maps to the same `CourseRejected` error, as the code index's does today.

Sketch of the store change:

```ts
// inside db.transaction(async (tx) => { ... }) in writeCourse
const rows = identifiersOf(write.course).map((id) => ({
  key: `${write.course.institutionId}:${id.value}`,
  courseId: write.course.id,
  kind: id.kind,
}));

await tx
  .delete(courseIdentifiers)
  .where(
    and(
      eq(courseIdentifiers.courseId, write.course.id),
      notInArray(courseIdentifiers.key, rows.map((row) => row.key)),
    ),
  );
// a key this course already holds is skipped; a key another course holds is a unique violation
await tx
  .insert(courseIdentifiers)
  .values(rows)
  .onConflictDoNothing({ target: courseIdentifiers.key, where: eq(courseIdentifiers.courseId, write.course.id) });
// then the course, its history row and the outbox row, as today
```

And the test that proves it, which today would fail:

```ts
// src/http/courses.test.int.ts
it('refuses the second of two concurrent saves where a code meets a previous code', async () => {
  // Arrange: two courses of one institution, neither holding X

  // Act
  const [a, b] = await Promise.all([putCode(course1, 'CS101'), putPreviousCode(course2, 'CS101')]);

  // Assert
  expect([a.status, b.status].sort()).toEqual([200, 422]);
});
```

## What each option prevents

| | Lookup and code indexes (today) | Plus `course_identifiers` |
| --- | --- | --- |
| A v2 save racing another v2 save | code against code prevented; previous codes can clash | prevented |
| Legacy and its import | identical codes refused; previous codes can clash, and the data contract audit measures it | the same (legacy doesn't write it) |
| Needs a cleanup first | done: the indexes exist | a backfill, which reports existing clashes |
| Needs the legacy team | told that duplicate codes fail | no |

## Rolling it out

1. **Backfill** `course_identifiers` from `courses`. Every duplicate key is an existing clash,
   and the backfill reports it instead of failing. Those go to the institution or support to
   resolve.
2. **Write rows in `saveCourse`**, keyed only for identifiers without an existing duplicate.
   A course that already clashes behaves as it does today until someone resolves it.
3. **Add the concurrent-save test.**
4. **Later, with the legacy team:** legacy writes `course_identifiers` too.

## Open questions

- **Is the race likely?** Two registrars saving a code and a matching previous code within
  milliseconds is rare. Bulk edits or imports through v2 would make it likely. If v2 will take
  imports, build this before that.
- **Should legacy ever be blocked on previous codes?** If yes, step 4 needs an owner on the
  legacy side.
