---
title: "Starting from a known state"
summary: "How to seed a database to a named, repeatable scenario for a test, a demo or a bug report, and how to add one."
sidebar:
  order: 100
---

Every integration test seeds a named scenario first, and so can you:

```bash
pnpm --filter @catalogue/core seed --list
pnpm --filter @catalogue/core seed university-catalogue --seed 42
```

The same seed writes the same rows, ids included, every time. A seed empties the `courses`
(with their assessments and prerequisites), `institutions`, `course_history` and `outbox` tables
first, and refuses any database that is not on localhost or PGlite.

## Scenarios

| Scenario | State |
| --- | --- |
| `university-catalogue` | One university with three valid courses |
| `course-with-previous-codes` | A course renumbered twice, holding two previous codes |
| `training-provider` | A training provider, whose courses need no assessment to be complete |
| `external-code-institution` | An institution allowed to use external codes, with one course that does |
| `two-institutions-same-code` | Two institutions each holding a course with the same code, which is allowed |
| `previous-code-clash-incident` | One course's code is another course's previous code: needs `--allow-invalid` |

A scenario the rules refuse is not written unless you pass `--allow-invalid`. That flag is
for reproducing data the legacy API let in, such as the legacy spreadsheet import, which writes straight to the table and skips validation. The database itself refuses two identical codes, so a scenario can only hold clashes no index can see.

## Add a scenario

Add an entry to `packages/core/src/seed/scenarios.ts`. Build courses with `buildCourse(f, institution, overrides)`:
it runs the same rules as the API, so a course it builds is one the API could have saved.
