---
title: "The courses data contract"
summary: "How a versioned data contract measures what rows in a shared table really look like, in tests, in CI and in production, where a Zod schema only fails at read time."
sidebar:
  order: 30
---

> **Status: proposed.** `autotel-datacontract` is not installed yet. This page explains the
> design and gives the code to add. The "Adopting it" section lists the steps.

## The problem

This service does not own the `courses` table. It shares it with the legacy
admin app, and anything else that writes there, including the legacy spreadsheet import, which skips
validation (see the `previous-code-clash-incident` scenario). Both APIs read what the other wrote.

The repo already has three contracts. None of them covers the stored row:

| Contract | Between | Where | Checked by |
| --- | --- | --- | --- |
| HTTP | clients and this API | `apps/api/src/http/course-contract.ts` → `apps/api/contracts/openapi.json` | `contract.test.ts`, autocatalog in CI |
| Telemetry | this API and dashboards and alerts | span attributes set through autotel's `requestCtx` | `[telemetry-contract]` in `apps/api/src/server.test.int.ts` |
| Persistence | this API and Postgres, one direction only | `Course` (Zod), parsed in `packages/core/src/courses/store.ts` | parsing at read time, plus column types and constraints |

`Course` is the closest, but:

- **It fails late.** It finds out a legacy row has an unexpected shape when a user's
  `GET` throws and returns a 500. Nobody knows how many such rows there are until they
  hit them.
- **It binds only this service.** Legacy can't read it, and nothing stops a legacy change from
  writing a shape v2 can't read.
- **It doesn't keep a record over time.** A parse failure is one error log line. You can't
  answer "how many legacy rows are malformed, and is that number going down?"

## What a data contract adds

A data contract is a YAML file in the [Open Data Contract Standard](https://bitol-io.github.io/open-data-contract-standard/)
(ODCS v3). It states what every row in a table promises: fields, types, required
and nullable fields, allowed values, and quality rules. It is versioned with SemVer.
[`autotel-datacontract`](https://www.npmjs.com/package/autotel-datacontract)
checks it in three places:

| Where | Call | What you get here |
| --- | --- | --- |
| Before cutover, against production data | `profileRecords` + `inferObject`, then `checkRecords` | A first draft from the existing rows. Then a report of every variance: fields the contract does not know, broken types, missing required fields, each with a count and a rate. These are the rows that would 500 today. |
| In tests | `checkRecords` | Proof that every row `saveCourse` and `seedScenario` write keeps the promise. v2 can't write a row legacy can't read. |
| In production, on every read | `createContractGuard` from `autotel-datacontract/runtime` | OpenTelemetry counters (`datacontract.records` by outcome, `datacontract.violations` by field) in Datadog. They show which legacy writers keep the promise and which don't, and the trend over time. |
| In a pull request | `autotel-datacontract check base.yaml new.yaml` | CI fails when the contract change is breaking but the version bump is too small. This does for the stored shape what autocatalog does for `openapi.json`. |

The same autotel stack is already in this repo: the guard records its metrics on the active
span, so a violation shows up on the `GET /v1/courses/:id` trace that read the row.
Reports name fields by contract path only, never values, so course codes and titles stay out of
telemetry.

## How the pieces fit

```text
                    contracts/courses.odcs.yaml  (committed, SemVer)
                     │            │              │                │
          draft/audit│      tests │      runtime │             CI │
                     ▼            ▼              ▼                ▼
   sample of prod courses  rows saveCourse    store.ts reads   check origin/main
   → checkRecords          writes             → guard.check    vs this branch
   → variance report       → checkRecords     → metrics +      → exit 1 if
                           → must pass          span attrs       under-bumped
```

## Examples

### 1. The contract

`contracts/courses.odcs.yaml`, beside `openapi.json`. A starting subset with field names from
`packages/core/src/db/schema.ts` (the Drizzle keys a `select` returns). Draft the full version from data (example 2), don't write it by hand.

```yaml
apiVersion: 'v3.2.0'
kind: 'DataContract'
id: 'courses'
name: 'Courses'
version: '1.0.0'
status: 'active'
description:
  purpose: 'Course rows shared by the legacy admin app and course-catalogue-api. Both read and write them.'

schema:
  - name: 'courses'
    physicalType: 'table'
    description: 'One row per course an institution owns'
    properties:
      - name: 'id'
        logicalType: 'string'
        primaryKey: true
        logicalTypeOptions:
          pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      - name: 'institutionId'
        logicalType: 'string'
        required: true
        description: 'Owning institution. Every query filters on it.'
      - name: 'title'
        logicalType: 'string'
      - name: 'code'
        logicalType: 'string'
        description: 'Upper case, separators stripped (cs-101 is stored as CS101)'
      - name: 'credits'
        logicalType: 'number'
        description: 'Rounded to a whole number'
        logicalTypeOptions:
          minimum: 0
      - name: 'previousCodes'
        logicalType: 'array'
        items:
          logicalType: 'string'
      - name: 'extra'
        logicalType: 'object'
        description: 'Legacy fields /v1 does not model (enrolledCount, roomBookings...)'
      - name: 'totalWeight'
        logicalType: 'number'
      - name: 'valid'
        logicalType: 'boolean'
        required: true
        description: 'false when a soft rule failed; validationErrors says which'
      - name: 'validationErrors'
        logicalType: 'array'
        items:
          logicalType: 'string'
      - name: 'updatedAt'
        logicalType: 'timestamp'
        required: true
        description: 'Moved by every legacy write path; the ETag depends on it'
```

Assessments and prerequisites live in their own tables (`course_assessments`,
`course_prerequisites`); each gets its own schema entry once `courses` has settled.

The contract only states what a single field can promise. Clash rules (a code unique per
institution across `code` and `previousCodes`) stay in `packages/core/src/courses/rules.ts` and
the unique indexes.

### 2. Draft and audit from production data

`auditDatabase` from `/db` can read a SQL table in place. This example reads a sample through
Drizzle instead, so the field names match the store's, and passes the rows to
`profileRecords`, `inferObject` and `checkRecords`. A JSON round trip turns `Date` into strings.
`lenient: true` then reads those strings as the declared types.

```ts
// scripts/audit-courses.ts (run against a read replica or a restored snapshot)
import { readFileSync } from 'node:fs';
import { checkRecords, formatReport, inferObject, parseContract, profileRecords } from 'autotel-datacontract';
import { connect } from '../src/db/connection.ts';
import { courses } from '../src/db/schema.ts';

const { db } = await connect(process.env.DATABASE_URL!);
const sample = JSON.parse(JSON.stringify(await db.select().from(courses).limit(10_000)));

// No contract yet: draft one from what is there, then edit and commit it.
console.log(inferObject('courses', profileRecords(sample)));

// With a contract: where do the data and the promise disagree?
const { contract } = parseContract(readFileSync('contracts/courses.odcs.yaml', 'utf8'));
const report = checkRecords(contract, 'courses', sample, { lenient: true, sampled: true });
console.log(formatReport(report));
```

The output is the list of rows `Course` would reject, grouped by field
(`credits` below-minimum, 12 rows (0.4%)). Fix the data, or loosen the
contract and the Zod schema together, before v2 serves those institutions.

### 3. Tests: v2 can't write a row legacy can't read

```ts
// packages/core/src/courses/data-contract.test.int.ts
import { readFileSync } from 'node:fs';
import { checkRecords, formatReport, parseContract } from 'autotel-datacontract';
import { courses } from '../db/schema.ts';
import { withTestDb } from '../testing.ts';

const { contract } = parseContract(readFileSync('contracts/courses.odcs.yaml', 'utf8'));
const db = withTestDb();

it('every course the seed and saveCourse write keeps the courses contract', async () => {
  // Arrange
  await seedScenario(db, 'university-catalogue', { seed: 5 });
  // ...save a course through the core...

  // Act
  const rows = JSON.parse(JSON.stringify(await db().select().from(courses)));
  const report = checkRecords(contract, 'courses', rows, { lenient: true });

  // Assert
  expect(report.status, formatReport(report)).toBe('passed');
});
```

### 4. Production: a record over time

Check each row as the store reads it, in `record` mode: the guard records and returns,
and never throws. `Course.parse` still decides whether the read succeeds. The guard only adds
evidence.

```ts
// packages/core/src/courses/store.ts
import { createContractGuard } from 'autotel-datacontract/runtime';

const guard = createContractGuard(contract, { object: 'courses', lenient: true });

// in findCourse, on each row before withChildren parses it:
guard.check(JSON.parse(JSON.stringify(row)));
```

In Datadog, `datacontract.records{datacontract.outcome:invalid}` divided by all records gives
the share of legacy rows that break the promise. Group
`datacontract.violations` by `datacontract.violation.property` to see which field. Use
`mode: 'throw'` only in a quarantine step that must hold bad data back, never on a user's
read.

### 5. CI: breaking changes need a major bump

```yaml
- run: pnpm exec autotel-datacontract lint contracts/courses.odcs.yaml
- run: |
    git show origin/main:contracts/courses.odcs.yaml > "$RUNNER_TEMP/base.odcs.yaml"
    pnpm exec autotel-datacontract check "$RUNNER_TEMP/base.odcs.yaml" contracts/courses.odcs.yaml
```

The diff reads changes from the reader's side. Removing a field, changing a type, or making
a required field optional is breaking, so it needs `2.0.0`. Adding an optional field is
minor. For example, if this service stops writing `totalWeight`, CI fails until
someone bumps the major version, and that bump is the prompt to tell the legacy team.

## Message contracts: what gets read after this process has gone

**Status: in place.** `packages/core/src/courses/message-contracts.test.ts` uses `autotel-message-contract`.

The ODCS contract covers a whole table and the data in it. Two formats need a narrower
check: the exact shape of one message, written now and read later by someone else.

| Format | Written by | Read by | Check |
| --- | --- | --- | --- |
| `course.saved` outbox payload (`CourseSaved`, a Zod schema) | `saveCourse`, in the transaction | the relay, possibly after a deploy | snapshot, plus today's schema must read the approved v1 bytes |
| `course_history` ops | `historyOps` | the legacy admin app's history view | snapshot of a typical edit |

The approved bytes are committed in `packages/core/src/courses/__contracts__/`. If you rename `isNew`, both
`course.saved` tests fail. One shows the diff. The other shows that the new reader can't read
a row an old writer stored. After an intended change:

```bash
AUTOTEL_CONTRACT_UPDATE=1 pnpm test:unit   # rewrite the approved files, then review the diff
```

A breaking change to `CourseSaved` needs a `version: 2` event, and the relay has to keep reading
v1 until the outbox holds no v1 rows. Add a `course.saved.v2` snapshot beside v1. Don't
overwrite v1.

## Adopting it

1. `pnpm add autotel-datacontract @opentelemetry/api` (0.1.0; `/runtime` needs the OTel API as
   a direct dependency under pnpm).
2. Draft `contracts/courses.odcs.yaml` from a production sample (example 2). Review it with the
   legacy team, because it binds them too.
3. Add the integration test (example 3), so `pnpm check` holds v2 to it.
4. Add the read guard (example 4) and a Datadog monitor on the invalid rate.
5. Add the two CI steps (example 5).
6. Repeat for `institutions` and `course_history` once `courses` has settled. The `course.saved` event
   and the history ops already have message contracts (above).

## Limits

- Sample-based audits: a report on a sample that didn't read every row is `incomplete` for the
  rules it couldn't check. Read the whole table for a full verdict on a snapshot.
- Legacy fields this service doesn't declare are kept in `extra`, a jsonb column. The contract
  declares `extra` as an object and does not check the keys inside it; give it properties if a
  legacy field starts to matter.
