---
title: "Runbooks"
summary: "What to check and what to do when the outbox backs up, saves start failing, or pods stop being ready, using the traces, metrics and logs this API emits."
sidebar:
  order: 50
---

A runbook is for the person paged at 3 a.m. who has never read the code. Each one says what the
alert means, where to look first, what usually causes it, and what to do. Every check uses a
signal the service already emits; [Alerting](./alerting.md) lists them.

Two habits help with all three:

- **Start from a request id.** Every error body carries a `requestId`. So do the
  `request failed` and `security.denied` log lines, and the request's trace (`request.id` on the
  root span). A user's screenshot of an error is
  enough to find the trace.
- **Check what changed.** A deploy of this API, a deploy of the legacy admin app, a migration, a
  secret rotation. Most incidents start with one.

## The outbox backlog is growing

**Symptom.** `outbox.oldest_age` or `outbox.pending` keeps climbing, `outbox.delivery_lag` is high,
or `outbox.events` shows `outcome: dead`.

**Check.**

1. `OUTBOX_PUBLISHER` on the running pods. With `none`, no relay runs and the backlog grows by
   design. The startup log line `course-catalogue-api listening` records `outboxPublisher`.
2. `outbox.events` by outcome. Mostly `failed` means the publisher is refusing events. No
   outcomes at all means the relay is not running or cannot reach the database.
3. Logs for `outbox relay failed`: the relay loop itself failed, usually on the database.
4. Traces for `outbox publish course.saved` spans with an error. Each continues the trace of the
   save that wrote the event, so the save and its failed publish read as one trace.
5. The stuck rows themselves:

   ```sql
   SELECT id, type, occurred_at, attempts, locked_until, last_error
   FROM outbox
   WHERE published_at IS NULL
   ORDER BY occurred_at
   LIMIT 20;
   ```

**Likely causes.** The broker or subscriber is down or rejecting events; one malformed event
fails every time (`last_error` repeats on the same id); no pod runs a relay; the database is slow,
so claims time out.

**Actions.**

- Fix the publisher's side first. Events with fewer than 10 attempts retry on their own.
- Events at 10 attempts are dead: the relay skips them. Once the cause is fixed, put them back:

  ```sql
  UPDATE outbox SET attempts = 0, last_error = NULL
  WHERE published_at IS NULL AND attempts >= 10;
  ```

  Delivery is at least once, so consumers already handle a repeat.
- A single event that can never be published: record why, then mark it published by hand so it
  stops counting. Do not delete it; the row is the record that the save happened.
- Do not scale the relay up to clear a backlog that is failing. More pods fail faster.

## Save errors are up

**Symptom.** `courses.saves` with `outcome: DbError` or `UnexpectedError` is rising, and clients
see `500 INTERNAL_ERROR`.

**Check.**

1. Logs for `request failed`. There is one line per 5xx, with `code`, `requestId` and the cause's
   name, message and stack, redacted. The client only sees the generic message; the cause is here.
2. The trace for one of those `requestId`s. The span that failed is under `saveCourse`: a SQL span
   such as `UPDATE courses` or `INSERT outbox`, with the error recorded on it.
3. Whether it is all saves or some. Group `courses.saves` by `mode`, and the HTTP duration metric
   by `http.route` and status. One institution, or one course, points to data. Everything points to
   the database.
4. The database: connections, locks, and long-running queries, including any from the legacy app
   or a migration.

**Likely causes.**

- The database is down, failing over, or out of connections. `/ready` will be failing too; see
  below.
- A migration or backfill holds locks on `courses`; see
  [Zero-downtime migrations](./zero-downtime-migrations.md).
- A legacy row the store cannot read. The store parses every row it loads, and a row the schema
  refuses is a `DbError` too. These cluster on particular courses.
- A deploy of this API. Compare the start of the errors with the rollout.

**Actions.** Roll back a deploy that lines up with the errors. Stop a migration or backfill that
holds locks. For a bad legacy row, the save of that course fails until the row is fixed; record
the course id and the field, and see [The courses data contract](../consistency/data-contract.md). Do not
restart pods for a database problem: it does not help, and it drops requests in flight.

Refusals (401, 402, 403) are not in this alert. If those spike, look at `security.denied` log
lines, which record the code, `requestId`, method, path and whether a token was present.

## Readiness is failing

**Symptom.** Pods leave the load balancer, `/ready` answers `503 NOT_READY`, and the gateway
returns 502 or 503 when none are left.

**Check.**

1. Call `/ready` and `/health` on a pod directly (the gateway does not route them). `/health` 200
   with `/ready` 503 means the process is fine and the database is not answering `select 1`.
2. Whether pods are draining. During a deploy each terminating pod answers 503 for
   `SHUTDOWN_DRAIN_MS` on purpose.
3. The database from inside the cluster: is it up, reachable, accepting this user's credentials,
   and below its connection limit?
4. Pod logs since start. A bad configuration value or an unresolvable `aws-sm://` reference stops
   the process before it listens, so the pod crash-loops instead of failing readiness.

**Likely causes.** The database is down or failing over; a network policy or security group
change; the database password was rotated, but pods still hold the old one; the connection limit
is reached, often by another client of the same database.

**Actions.**

- Let liveness stay green. It checks only the process, on purpose, so a database outage does not
  restart every pod; they rejoin on their own when `select 1` succeeds again.
- After a credential rotation, roll the pods. Secret references resolve once, at startup.
- If the database is out of connections, find who holds them before adding more pods. Each pod
  opens its own pool, so scaling up makes it worse.
