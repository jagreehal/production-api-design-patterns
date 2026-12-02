---
title: Introduction
summary: What this book teaches, who it is for, and how each chapter is written.
sidebar:
  order: 10
---

This book builds one HTTP API the way you would run it in production, and explains every decision
on the way. The API is small on purpose: one resource, a **course** in a catalogue that an
institution (a school, a university, a training provider) manages. Small enough to read in full,
big enough to need everything a real service needs: authentication, concurrency control, safe
retries, a contract clients can rely on, a transaction that keeps three tables in step, telemetry
you can alert on, and a gateway in front.

It is for developers who can already build an endpoint and want to know what separates one that
works on their machine from one that survives real clients, retries, deploys and incidents.

## How each chapter is written

Most chapters follow the same shape:

- **First attempt.** The design you might reasonably write first. It works, and its cost only
  shows up later: a lost update, a retry that charges twice, a contract that drifts from the code.
- **What we kept.** The design in this repository, with the code.
- **Why.** The principle, so you can apply it to an API that is not about courses.

Every example comes from the repository, and the tests named in each chapter prove it.

## The parts

1. [Shaping the code](../code/one-core-thin-callers.md): one core that holds the rules, thin
   callers over it, failures as values, and one exhaustive map from errors to HTTP.
2. [HTTP design](../http/resources-and-methods.md): resources and methods, lists that page,
   status codes, one error format, ETags, idempotency keys and caching.
3. [The contract](../contract/generate-the-openapi-document-then-test-it.md): an OpenAPI document
   generated from the code and tested, and what `/v1` promises not to break.
4. [Security](../security/gateway-and-node.md): what a gateway owns, what the service must still
   do itself, and errors that tell an attacker nothing.
5. [Data and consistency](../consistency/one-transaction-course-history-event.md): one transaction for the
   change, its history and its event; uniqueness the database guarantees.
6. [Running it in production](../operations/running-in-production.md): what sits in front,
   configuration, probes and shutdown, migrations without downtime, traces, alerts and runbooks.
7. [Using the API](../consumers/quickstart.md): the same API from the client's side.

[Problem types](../problems/index.md) documents every error the API sends. The
[case study](../case-study/the-example-domain.md) explains the course domain the examples use, and
the [appendix](../appendix/design-review.md) checks the API chapter by chapter against Arnaud
Lauret's *The Design of Web APIs*.

## What this book leaves out

Each of these was considered and left out, for a reason that may not hold for your API:

| Idea | Why not here |
| --- | --- |
| A closed enum for error codes | Each new code would break generated clients. Codes are a documented, open set. |
| OAuth scopes in the contract | The gateway decides route access, and catalogue rights split read from write. Revisit when third parties get tokens. |
| Hypermedia (HAL, Siren) | No client follows links generically. |
| An OpenAPI linter (Spectral) | Spectral cannot read OpenAPI 3.2, so the contract test makes the general checks itself. |
| Rate limiting in Node | The gateway counts across pods. A per-process limit multiplies by the pod count and resets on every deploy. |

Next: [run it](run-it.md).
