---
title: "Zero-downtime migrations"
summary: "How to change a shared Postgres schema while old and new code both run against it, using expand and contract with Drizzle, batched backfills and concurrent indexes."
sidebar:
  order: 20
---

A rolling deploy replaces pods a few at a time. For minutes, old and new code serve requests side
by side against one database. A migration that only the new code understands breaks the old pods
for those minutes, and a rollback brings the old code back to a schema it cannot read.

Here the problem never ends with the deploy. The legacy admin app reads and writes the same
`courses`, `course_assessments`, `course_prerequisites` and `course_history` tables, and it
deploys on its own schedule. Every schema change must work for code this repo does not control.

## What the repo automates, and what it does not

`packages/core/src/db/schema.ts` declares the tables in Drizzle. From `packages/core`:

```sh
pnpm db:generate   # drizzle-kit writes SQL for the change to drizzle/, beside 0000_init.sql
pnpm db:migrate    # drizzle-kit applies pending migrations to DATABASE_URL, on a laptop
```

Tests and `pnpm dev:memory` run on PGlite, which `packages/core/src/db/connection.ts` migrates in
process, so every test runs against the generated SQL.

**First attempt.** Each pod runs pending migrations when it starts.

Several pods start at once and race to migrate. A slow migration holds every pod out of
readiness, and a failed one crash-loops the whole deployment.

**What we kept.** A migration job, separate from the server. `apps/api/src/migrate.ts`
(`pnpm -C apps/api migrate`, or `node src/migrate.ts` in the production image) calls
`migrateDatabase` from `packages/core/src/db/connection.ts`, which applies every pending
migration in `drizzle/` in one transaction, then exits. It reads only `DATABASE_URL`, through the
same resolver as the server, so an `aws-sm://` reference works and the job needs no token keys.
The release runs it once per deploy, before the rollout: a Kubernetes Job or a pre-deploy step.
The server never migrates.

**Why.** One step, run once, before the pods roll, fails in one place, and one transaction means a
failed run leaves the schema as it was. `pnpm image:smoke` runs the job twice against a real
Postgres in CI, so it is known to apply and to be a no-op the second time.

What the job cannot check is whether a migration is safe while old code still runs. Splitting a
change into safe steps is the release's job, and the rest of this page is how to split it.

## Expand, then contract

**First attempt.** Change the schema to what the new code wants, deploy both together.

A rename or a drop lands before the old pods are gone. They select a column that no longer
exists and every request fails until the rollout finishes. The legacy app fails until someone
changes it too.

**What we kept.** Every change is split into steps that are each compatible with the code on
either side of them:

1. **Expand.** Add what the new code needs, in a form the old code ignores: a nullable column, a
   new table, a new index. Old code keeps working because Drizzle selects the columns it
   declares by name, so a column it does not know is invisible to it.
2. **Migrate.** Deploy code that writes both shapes and reads the new one, and backfill the rows
   already there.
3. **Contract.** Once nothing reads or writes the old shape, remove it.

**Why.** At every moment the schema in the database works with every version of the code that
might be running, including the one a rollback would bring back.

## Adding a column

Say courses gain a `summary`. Add it nullable, with no default:

```ts
// packages/core/src/db/schema.ts
summary: text('summary'),
```

`pnpm db:generate` writes `ALTER TABLE "courses" ADD COLUMN "summary" text;`, which Postgres
applies without rewriting the table. Run it, then deploy the code that uses it.

Avoid `.notNull()` without a default. The legacy app inserts courses without knowing the column
exists, and every one of those inserts would fail. A constant default (`.notNull().default('')`)
is safe for legacy and cheap on Postgres 11 and later, but it makes "no summary" and "an empty
summary" the same value, so prefer nullable unless the default means something.

## Renaming a column, in three deploys

Say `level` should become `study_level`. A rename in one migration breaks every pod still
running and the legacy app at once. drizzle-kit even asks whether you meant a rename or a drop
and add; the honest answer for a shared table is neither.

**Deploy 1: expand and write both.** Add `study_level` (nullable). Deploy code that writes the
same value to both columns on every save and still reads `level`. Then backfill.

**Deploy 2: read the new column.** Once the backfill is done, read `study_level`, and keep writing
both. A rollback to deploy 1 is still safe, because `level` is still current.

**Deploy 3: contract.** Stop writing `level`, then drop it in a later migration. This step waits
for the legacy app: it must read `study_level` before `level` can go. Until it does, deploy 2 is
where the change stays, and that is fine.

Writes that bypass this code, such as legacy edits and one-off scripts, only write `level` until
they change. Between deploy 1 and the legacy app's change, a trigger that copies one column to the
other keeps them in step. It is a deliberate, temporary exception to the "no triggers" rule in
`schema.ts`; drop it with the old column.

## Backfills in batches

One `UPDATE courses SET study_level = level` locks every row it touches until it commits, and on
a large table it holds those locks for minutes. Saves from both apps queue behind it.

Backfill in small batches, each its own short transaction, and repeat until nothing is left:

```sql
UPDATE courses
SET study_level = level
WHERE id IN (
  SELECT id FROM courses
  WHERE study_level IS NULL AND level IS NOT NULL
  LIMIT 1000
  FOR UPDATE SKIP LOCKED
);
```

Do not touch `updated_at`. A course's `ETag` is its `updated_at`, so a backfill that bumps it
makes every client's next `If-Match` fail with `412 COURSE_CHANGED`, although nothing they can see
has changed. See [Lost updates](../http/lost-updates-etag-and-if-match.md).

## Indexes, concurrently

A plain `CREATE INDEX` blocks writes to the table for as long as it builds.
`CREATE INDEX CONCURRENTLY` does not, but Postgres refuses it inside a transaction, and
the migration job applies migrations inside one. Run a concurrent index as its own step, outside
the job. Then declare the index in `schema.ts`, generate the migration, and edit its
`CREATE INDEX` to `CREATE INDEX IF NOT EXISTS`, so the declared schema and the database agree and
the migration is a no-op where the index already exists. If a concurrent build
fails, it leaves an `INVALID` index behind; drop it and build again.

The same applies to `DROP INDEX`: use `DROP INDEX CONCURRENTLY`.

## A checklist for a migration on shared tables

- Does the code running now, and the legacy app, still work after this migration alone?
- Does the code you are about to deploy still work if you roll it back after the migration?
- Is every new column nullable or given a meaningful default?
- Is any rewrite of existing rows a batched backfill that leaves `updated_at` alone?
- Is every index on a busy table built concurrently?
- Has the legacy app stopped using anything you are about to drop?
