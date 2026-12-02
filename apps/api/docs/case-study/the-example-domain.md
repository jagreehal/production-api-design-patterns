---
title: "The example domain"
summary: "What a course, an institution, the legacy admin app and /v1 are, and why the book's scenario is a new API built beside a legacy app that shares its data."
sidebar:
  order: 10
---

Every chapter of this book uses one example: a course catalogue. This part describes that domain
in full, so the examples elsewhere have something solid behind them. You do not need to know
anything about education to follow it.

## The pieces

**An institution** is a school, a university or a training provider. It owns a catalogue of
courses, and every course belongs to exactly one institution. Institutions differ in ways the
rules care about: some identify courses by an external code (an exam board's or a national
register's) instead of their own code, each has default credits for a new course, a training
provider's courses need no assessments, and an institution locked for an unpaid subscription is
refused with `402`. Users hold rights per institution: Edit (registrars) may change the
catalogue, View (teachers) and Approval (the curriculum committee) may read it.

**A course** is one unit of teaching: a module, a class, a training session. It has a title, a
code, credits, the assessments that make up its mark, and the courses a student must pass first.
A course may be saved while incomplete, as a draft (`valid: false`), but never in a state that
breaks a rule such as two courses sharing a code. [Courses in the admin app](./in-the-app.md)
maps each field to what a registrar sees.

**The legacy admin app** is the Node application institutions use today. Registrars edit courses
in it, and its spreadsheet import loads them in bulk. It enforces its rules in save hooks on its
course model, and it keeps working while the new API is built.

**`/v1`** is the new API this book builds: `/v1/courses`, served by `apps/api` over the core in
`packages/core`. It writes the same `courses` tables as the legacy app, so either can read what
the other wrote. Its rules are ported from the legacy save hooks, and its answers are documented
in [Saving a course](./saving-a-course.md).

## Why a migration beside a legacy app

A tutorial API usually starts from an empty database. Few production APIs do. Far more often a
new service grows beside an old one, takes over one domain at a time, and shares its data until
the old code can be switched off: the strangler pattern. That is the realistic case, and it is
where most of the hard decisions in this book come from:

- the old app keeps writing rows the new rules would refuse, so reads must tolerate them
  ([Strict writes, tolerant reads](../security/strict-writes-tolerant-reads.md));
- every rule the old app enforces needs a deliberate decision in the new one, or it silently
  goes missing ([Who sees what](../security/who-sees-what-404-403-and-402.md));
- an edit through the old app must still count as a change for the new API's ETags
  ([Lost updates](../http/lost-updates-etag-and-if-match.md));
- a uniqueness rule must hold against writers this service does not control
  ([Uniqueness](../consistency/uniqueness.md)).

The legacy app's own tests are the record of what clients rely on.
[What changed from the legacy API](./legacy-parity.md) goes through them, and says where `/v1`
keeps the old behaviour and where it answers differently on purpose.
