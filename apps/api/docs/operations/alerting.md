---
title: "Alerting"
summary: "How to turn the metrics this API already emits into a few service-level objectives, and why alerts should page on what users feel rather than on what might be causing it."
sidebar:
  order: 40
---

**First attempt.** Alert on causes: CPU above 80%, a database connection error, a pod restart.

These fire when nothing is wrong for users, and stay quiet when something is. A busy pod at 85%
CPU may serve every request well. A save that fails because of a legacy row nobody has seen
before trips no infrastructure alert at all. People learn to ignore the pager.

**What we kept.** A handful of service-level indicators (SLIs) measured from the metrics the code
already emits, an objective (SLO) for each, and alerts on how fast each objective is being
missed. Causes go on dashboards and in [runbooks](./runbooks.md), where someone already paged
looks for them.

**Why.** A user does not experience CPU. They experience a save that fails, a page that is slow,
or a change that never reaches the system that should hear about it. Alert on those, and every
page means someone is being let down.

## The signals that exist

| Metric | Emitted by | Labels |
| --- | --- | --- |
| `courses.saves` (counter) | `saveCourse` in `packages/core/src/courses/save-course.ts` | `outcome`: `created`, `replaced`, `updated`, `replayed`, or the error type (`CourseRejected`, `CourseChanged`, `DbError`, `UnexpectedError`...); `mode` |
| HTTP server duration (histogram) | the http instrumentation in `src/instrumentation.ts` | `http.route` (`/v1/courses/:id`), method, status code |
| `outbox.events` (counter) | the relay, `packages/core/src/outbox/relay.ts` | `outcome`: `published`, `failed`, `dead`; `type` |
| `outbox.delivery_lag` (histogram, ms) | the relay | `type` |
| `outbox.pending` (gauge) | `observeBacklog` in the relay | |
| `outbox.oldest_age` (gauge, ms) | `observeBacklog` | |

Every label is a closed set. `http.route` is the matched route, never the raw path, so one course
id does not make its own time series. `/health` and `/ready` are not traced, so probes do not
dilute the latency numbers.

## Three objectives

The numbers below are examples to start from, not measurements. Pick yours from a few weeks of
real traffic and what the institutions using the catalogue need.

**Saves succeed.** The share of saves that do not fail on our side:

```text
good  = courses.saves where outcome is not DbError or UnexpectedError
total = courses.saves
SLO   = 99.9% over 30 days
```

`CourseRejected` (422), `CourseChanged` (412) and the other caller errors count as good. The API
did its job: it refused a broken course or a lost update. Counting them as failures would page
someone because a registrar typed a duplicate code. For reads as well as writes, the same ratio
from the HTTP duration histogram (responses below 500 over all responses, per `http.route`) covers
`GET`.

**Requests are fast enough.** The share of requests to `/v1/courses/:id` and `/v1/courses` that
finish within a threshold, for example 99% under 300 ms for `GET` and 99% under 1 s for `PUT`,
`PATCH` and `POST`. A save runs a clash query and a transaction that writes the course, its history
entry and its event, so it gets a looser bound than a read. Count requests under the threshold rather than alerting on an average:
an average hides the slow tail that users actually hit.

**Events arrive.** The share of `course.saved` events published within a minute of the save,
from `outbox.delivery_lag`, for example 99% within 60 s. Two gauges back it up, because a relay
that publishes nothing records no lag at all:

- `outbox.oldest_age` above a few minutes means events are stuck, whatever the lag says.
- Any `outbox.events` with `outcome: dead` means an event gave up after 10 attempts and will not
  be delivered without someone acting. That is a page on its own, not a ratio: a dead event drops
  out of both gauges, so nothing else shows it.

With `OUTBOX_PUBLISHER=none`, the production setting until a broker adapter exists, nothing
publishes and `outbox.oldest_age` grows for ever by design. Turn the event alerts on with the
publisher, not before.

## Burn rate, briefly

A 99.9% objective over 30 days allows about 43 minutes of failure. Alerting the moment the error
rate crosses 0.1% pages for every blip; alerting when the month's budget is gone pages too late.
Alert instead on the *burn rate*: how many times faster than allowed the budget is being spent.

- **Page** when the last hour burns at 14.4 times the allowed rate (2% of the month's budget gone in
  an hour), and the last 5 minutes agree, so the page stops when the problem does.
- **Ticket** when the last 6 hours burn at 6 times the allowed rate, and the last 30 minutes agree.

Here is an example, in no particular tool's syntax. Translate it into your monitoring system's
rules:

```yaml
# Example only: the shape of the rules, not a file this repo loads.
- name: saves-failing-fast
  sli: courses.saves{outcome in [DbError, UnexpectedError]} / courses.saves
  objective: 0.999
  burn_rate: { long_window: 1h, short_window: 5m, factor: 14.4 }
  action: page
  runbook: operations/runbooks.md#save-errors-are-up
- name: saves-failing-slowly
  sli: courses.saves{outcome in [DbError, UnexpectedError]} / courses.saves
  objective: 0.999
  burn_rate: { long_window: 6h, short_window: 30m, factor: 6 }
  action: ticket
- name: outbox-stuck
  condition: outbox.oldest_age > 5m for 10m
  action: page
  runbook: operations/runbooks.md#the-outbox-backlog-is-growing
- name: outbox-dead-event
  condition: increase(outbox.events{outcome=dead}[15m]) > 0
  action: page
```

Every alert names a runbook. An alert someone cannot act on at 3 a.m. should be a dashboard.

## What is not an alert

- **Readiness failures.** The orchestrator acts on them by taking the pod out of rotation. If
  enough pods drop out that users notice, the availability SLO pages.
- **`security.denied` log lines.** One refusal is the API working. A sudden spike from one client
  is worth a log-based monitor that opens a ticket for whoever owns security; see
  [Refusals leave a record](../security/refusals-leave-a-record.md).
- **4xx responses.** A client sending bad requests is the client's problem, unless the rate
  changes after one of our deploys, which a dashboard shows.
