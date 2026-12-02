---
title: "One transaction: course, history, event"
summary: "Why a course, its history entry and its event are written in one transaction, with an outbox relay publishing the event afterwards."
sidebar:
  order: 10
---

This part is about keeping data correct when several writers share it. It covers the
transaction that writes a course, its history and its event together, with an outbox for the
event; uniqueness, where a lookup gives the clear error and a database constraint gives the
guarantee; and the data contract, a written promise about what a stored row looks like. The
course table is shared with the legacy admin app (see [The example domain](../case-study/the-example-domain.md)),
so every rule here has to hold even for rows this service did not write.

**First attempt.** Save the course, then write the history entry, then publish `course.saved`.

A crash between steps leaves a course with no history, or an event for a save that rolled back.
Downstream systems then disagree with the database.

**What we kept.** `writeCourse` writes the course, its history row and an outbox row in one
Postgres transaction. A relay (`packages/core/src/outbox/relay.ts`) polls the outbox and
publishes each event, continuing the trace stored with it. Postgres's LISTEN/NOTIFY could wake
it sooner; polling is enough until a second of delay matters.

**Why.** All three happen, or none does. A failed publish retries from the outbox without
touching the course. The event's payload and the history format have their own approved-bytes
tests (`packages/core/src/courses/message-contracts.test.ts`), because other systems read them;
[The courses data contract](./data-contract.md) explains them.
