---
title: Why each autotel package
summary: Why each observability package earns its place, traced through five whys from what it does to the root cause it answers, with the code that uses it.
sidebar:
  order: 60
---

The data in the shared `courses` table is unreliable. Legacy hooks, one-off scripts and
spreadsheet imports that skip validation have all written to it. This service adds a schema or a check at
every boundary, and these packages are how those checks run and report.

Each section asks "why?" five times. The chain starts from what the package does and ends at
the root cause it addresses. Each section then shows the code.

| Package | Status | Boundary it holds |
| --- | --- | --- |
| [`autotel`](#autotel) | in use | every request: traces, wide events, metrics, logs |
| [`autotel-backends`](#autotel-backends) | in use | where the telemetry goes |
| [`autotel-drizzle`](#autotel-drizzle) | in use | every query to the shared database |
| [`autotel-devtools`](#autotel-devtools) | in use (local) | what a developer sees before anything reaches Datadog |
| [`autotel-message-contract`](#autotel-message-contract) | in use (tests) | formats read after this process has gone: outbox events, history ops |
| [`autotel-datacontract`](#autotel-datacontract) | proposed | the stored `courses` row, shared with legacy |

## autotel

1. **Why add it?** To see what each request did: who called, which course, what came out of
   it, and how long the database took.
2. **Why do we need that?** Saves to the shared tables fail in ways the code didn't
   expect. A legacy course with a value this API has never seen is one example. We need to
   find which request, user and course hit it.
3. **Why can't the logs tell us?** Legacy samples traces at 1% at the head, which drops most
   errors. Without the trace, a failing save is a log line with no request, user or query
   around it.
4. **Why not raw OpenTelemetry?** Setting it up well means wiring a sampler, a redactor,
   exporters, log correlation and shutdown flushing by hand, in every service. autotel bundles
   these as one `init()` with production defaults: every error and slow request kept, 10% of
   the rest, and redaction on everywhere.
5. **Why does that matter here?** Because the data is unreliable, the errors are the signal.
   Sampling that drops them, or telemetry that leaks a token, would make the evidence useless
   or unsafe.

```ts
// packages/core/src/telemetry.ts: one init, which each app calls through initTelemetry
init({
  service,
  environment,
  sampling: environment === 'production' ? 'production' : 'development', // errors and slow kept
  attributeRedactor: { ...REDACTOR_PRESETS.default, keyPatterns: [/authorization/i /* ... */] },
  ignoreRoutes: ['/health', '/ready'],
  logs: true,
});

// src/http/routes/courses.ts: one wide event per request, not ten log lines
requestCtx.setAttributes({
  'course.id': course.id,
  'course.outcome': savedOutcome({ isNew, replayed, mode }),
  'course.valid': course.valid,
});

// packages/core/src/courses/save-course.ts: a metric an alert can use
const saves = createCounter('courses.saves', { description: 'Course saves by outcome' });
```

To find every save that left a course `valid: false` this week, query Datadog for
`@course.valid:false` on `PUT /v1/courses/:id`.

## autotel-backends

1. **Why add it?** To send the same telemetry to Datadog in production, and to any OTLP
   endpoint or the local devtools everywhere else.
2. **Why do we need several destinations?** Developers and the integration tests need to see
   the same spans that production sends. `server.test.int.ts` runs an OTLP receiver and checks
   them.
3. **Why not configure Datadog by hand?** Datadog needs a specific site, auth headers and
   log endpoint. Each service that copies the setup drifts from the others, and a wrong site
   (US instead of EU) drops data without any error.
4. **Why does drift matter?** The dashboards and alerts that watch the shared data rely on
   every service sending the same way. If one service is misconfigured, its errors don't
   appear, and that looks like clean data.
5. **Why is that the root cause?** Missing telemetry looks the same as healthy data. A preset
   that one team maintains removes a whole kind of silent failure.

```ts
// packages/core/src/telemetry.ts (simplified)
if (ddApiKey !== '') {
  init({ ...createDatadogConfig({ apiKey: ddApiKey, site: 'datadoghq.eu', service, environment, enableLogs: true }), ...common });
} else if (otlpEndpoint !== '') {
  init({ ...common, endpoint: otlpEndpoint }); // a collector, Grafana, the test's receiver
} else {
  init({ ...common, devtools: { port: 4318 } }); // local: autotel-devtools UI
}
```

## autotel-devtools

1. **Why add it?** To see this service's traces, logs and metrics locally, in a browser, with
   no Datadog account and no collector.
2. **Why locally?** Most bad-data bugs are reproduced on a laptop. You seed the scenario from
   the ticket (`pnpm --filter @catalogue/core seed previous-code-clash-incident --allow-invalid`) and replay the request.
   The trace shows which rule fired and which query found the clash.
3. **Why not just use the logs?** A save runs a clash query, a transaction that writes the course,
   its history and its event, and later an outbox publish. Interleaved in a terminal, that's a wall of JSON. As a trace, it's
   one tree under `PUT /v1/courses/:id`, with the wide-event attributes on the root.
4. **Why not send dev telemetry to Datadog?** It needs a key on every laptop, it mixes
   developers' noise into shared dashboards, and it takes seconds to minutes to show up. A
   local receiver is instant and private.
5. **Why does that matter here?** If seeing the telemetry is easy, people instrument new
   code as they write it, and check that a span or attribute exists before a dashboard relies
   on it. Without that, telemetry gets added after the incident that needed it.

`initTelemetry` in `packages/core/src/telemetry.ts` already sends here when neither `DD_API_KEY` nor
`OTEL_EXPORTER_OTLP_ENDPOINT` is set, so there's nothing to configure:

```ts
init({ ...common, devtools: { port: 4318 } }); // traces, metrics and logs to 127.0.0.1:4318
```

```sh
pnpm devtools        # terminal 1: receiver and UI at http://127.0.0.1:4318
pnpm dev:memory      # terminal 2: the API, seeded
TOKEN=$(pnpm -s dev-token <institution id>)
curl -H "Authorization: Bearer $TOKEN" localhost:3001/v1/courses/<course id>
```

The UI shows `GET /v1/courses/:id` with `SELECT courses` under it, and the Winston lines that
carry its `trace_id`.

If something else already holds port 4318 (another project's devtools, for example), the
receiver moves to 4319 and says so. The app still sends to 4318, so stop the other receiver
first.

## autotel-drizzle

1. **Why add it?** To get a span for every SQL query under the request that made it, named
   like `SELECT courses`.
2. **Why do we need query spans?** Clash checks, history writes and outbox rows all hit the
   shared tables inside one transaction. A slow or failing save is usually one of those
   queries.
3. **Why not use the stock `pg` instrumentation?** It patches the `pg` driver, so it sees
   nothing when PGlite runs the same queries in tests and `pnpm dev:memory`. autotel-drizzle
   wraps the Drizzle client, so both look the same. Its `db.query.text` carries no values,
   because Drizzle sends course codes, titles and institution ids as parameters, so the same
   query from a thousand requests groups as one.
4. **Why does grouping matter?** With unreliable data, the useful question is "which query
   shape is slow or failing, and how often". You can't answer it if every course code makes its own
   row.
5. **Why is that the root cause?** Two apps query the shared tables, and indexes are
   designed for known queries, such as the clash query over `code`, `previous_codes` and
   `external_code`. Grouped, value-free spans show which shapes need an index, without
   leaking the data they read.

```ts
// packages/core/src/db/connection.ts: wraps the Drizzle client, whether Postgres or PGlite is behind it
instrumentDrizzleClient(db, { dbSystem: 'postgresql', dbName, spanNaming: 'semconv', captureQueryText: true });
```

In a trace, `PUT /v1/courses/:id` shows the clash query, the course write, the history insert
and the outbox insert as child spans, with no values in their query text.

## autotel-message-contract

1. **Why add it?** To pin the exact bytes of the `course.saved` outbox event and the
   `course_history` ops, and fail a pull request that changes them.
2. **Why pin them?** Both are read after the process that wrote them has gone. The relay
   reads outbox rows that may predate a deploy. The legacy admin app's history view reads
   history rows that v2 writes.
3. **Why don't the existing tests catch a change?** They write and read with the same code.
   Rename `isNew` to `created` and every test still passes, because the writer and the reader
   changed together. Only the rows already stored keep the old name.
4. **Why is that dangerous here?** The shared tables already hold courses in shapes nobody
   fully knows. A format change that goes unnoticed adds one more, and this time it's our
   fault, written by the service meant to clean things up.
5. **Why is that the root cause?** A format another reader relies on is a contract, even when
   no schema registry or broker enforces it. Committing the approved bytes beside the test
   makes a change show up in review, where someone can decide on it.

```ts
// packages/core/src/courses/message-contracts.test.ts
it('serializes unchanged', () => {
  messageContract({ snapshot: 'course.saved.v1' })
    .given(CourseSaved.parse({ type: 'course.saved', version: 1, courseId, institutionId, isNew: false }))
    .whenSerialized()
    .thenContractIsUnchanged(); // compares with __contracts__/course.saved.v1.approved.txt
});

it('is still read by today’s schema when an older writer stored it', async () => {
  await messageContract({ snapshot: 'course.saved.v1' })
    .given(approvedSnapshot()) // the bytes a v1 writer stored
    .whenDeserializedAs((value) => CourseSaved.parse(value))
    .thenBackwardCompatible();
});
```

What a rename looks like when it fails:

```text
-   "created": false,
+   "isNew": false,
...
    - isNew: Invalid input: expected boolean, received undefined
```

To accept an intended change, run `AUTOTEL_CONTRACT_UPDATE=1 pnpm test:unit` and review the
diff. A breaking change gets a new `version: 2` event and a `course.saved.v2` snapshot beside
v1.

## autotel-datacontract

1. **Why add it?** To write down, in ODCS, what every row in the shared `courses`
   table promises, and check that promise against the data.
2. **Why write it down?** Two APIs and several scripts write the table, and each relies
   on assumptions about it that nobody has stated. `Course` (Zod), parsed as the store reads a
   row, is this service's assumption, and it applies only here.
3. **Why isn't `Course` enough?** It finds out at read time. A legacy row that
   breaks it turns into a user's 500, and nobody knows how many such rows exist until
   users hit them.
4. **Why does that matter now?** Before v2 serves an institution, we need to know how much of that
   institution's data it can read. After that, we need to know whether legacy writers keep making
   it worse.
5. **Why is that the root cause?** The data is unreliable because nobody owns a stated
   promise about it. Without a contract, "bad data" can't be measured, assigned or fixed.
   With one, every variance has a field, a count and a trend.

```ts
// Before cutover: audit a production sample against the contract
const sample = JSON.parse(JSON.stringify(await db.select().from(courses).limit(10_000)));
const report = checkRecords(contract, 'courses', sample, { lenient: true, sampled: true });
console.log(formatReport(report));
// - `credits` below-minimum: below the minimum, 12 rows (0.4%)

// In production: record each row as it's read, never throw
const guard = createContractGuard(contract, { object: 'courses', lenient: true });
guard.check(JSON.parse(JSON.stringify(row))); // datacontract.records{outcome:invalid}
```

[The courses data contract](../consistency/data-contract.md) has the full proposal: the contract file, the
test, the CI gate, and the steps to adopt it.

## Considered, not added

| Package | Why not yet |
| --- | --- |
| `autotel-schema` | It would declare the telemetry contract that `server.test.int.ts` checks by hand. Add it when a second service or an agent starts reading these spans. |
| `autotel-audit` | `course_history` already records who changed what. Its security-signal processor is worth adding when auth failures need alerting. |
| `autotel-pact`, `autotel-eventcatalog` | No consumer here has a Pact contract, and docs come from autocatalog, not EventCatalog. |
| `autotel-kafka` | Comes with the Kafka outbox adapter. |
