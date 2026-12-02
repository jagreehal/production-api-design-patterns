---
title: "Traces start in the caller"
summary: "Why the app that receives a request starts its trace and the shared core only adds spans to it, and why a trace header is trusted only from a gateway that sets it."
sidebar:
  order: 30
---

**First attempt.** The core initialises OpenTelemetry when it loads.

Each app would then fight over the global tracer, and you could not tell which caller made a save.

**What we kept.** Each app calls `initTelemetry({ service })` from `@catalogue/core/telemetry`
once, first thing. The core's main entry never does; its spans only join the active trace.

```
catalogue-api  GET /v1/courses/:id             catalogue-cli  catalogue courses update
                 └ SELECT courses                               └ run saveCourse
                                                                  ├ step loadContext
catalogue-web  POST /_serverFn                                    │  └ SELECT courses, SELECT institutions
                 └ tanstack.serverFn.updateCourse                 └ step persist
                     └ run saveCourse                                └ UPDATE courses, INSERT outbox
```

Each request also carries one wide event: `request.id`, `user.id`, `institution.id`, `course.id`,
`course.outcome`, `error.code`.

**Why.** Filter on the root span's service and you see which caller did what. The same `saveCourse`
spans appear under all three.

## Whose trace a request joins

**First attempt.** Honour any `traceparent` a request carries, as OpenTelemetry does by default.

Then any caller picks the trace its request lands in. It can hide a request inside someone
else's trace, or set the sampled flag to force its requests to be kept.

**What we kept.** `src/instrumentation.ts` drops `traceparent`, `tracestate` and `baggage` from
each incoming request before the HTTP span starts (`dropIncomingTrace` in `src/trace-trust.ts`),
so every request starts a trace of its own. `TRUST_INCOMING_TRACE=true` turns that off. Set it
only behind a gateway that sets the header itself. `gateway/kong.yml` does: Kong ignores the
client's `traceparent`, starts a trace, and passes it to Node as W3C, so Node's spans join Kong's.

The variable is read straight from the environment, not through config, because instrumentation
runs before config resolves.

**Why.** A trace header is input like any other. It is trustworthy only when something you control
wrote it.

## Where sampling happens

In production, autotel keeps every error and slow request and 10% of the rest, decided inside one
process. That works while the trace starts in Node. Once Kong starts it, Node would drop its part
of nine traces in ten while Kong keeps its span, leaving traces with nothing under the gateway.

So behind a gateway the decision moves. Kong keeps every trace (`KONG_TRACING_SAMPLING_RATE=1.0`;
its default of 1% would drop most errors before Node sees them). An OpenTelemetry Collector
between both services and the backend tail-samples: it waits for the whole trace, keeps errors,
slow ones and a share of the rest, and the services stop sampling. The repo's local setup sends
Kong's traces straight to autotel-devtools; the collector is a production component it does not
include.
