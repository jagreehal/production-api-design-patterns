---
title: The Design of Web APIs
summary: How this appendix checks the courses API against each chapter of Arnaud Lauret's book, and where the API departs from it on purpose.
sidebar:
  order: 10
---

*The Design of Web APIs* by Arnaud Lauret (2nd edition) builds an API design method in four
parts. This appendix holds `/v1/courses` up against it, chapter by chapter. It is a second
opinion on the main chapters: where the book and this API agree, the page says so briefly and
links to the chapter that explains the decision; where they differ, it says why.

| Page | Chapters |
| --- | --- |
| [Fundamentals](./fundamentals.md) | 1–7: capabilities, resources, HTTP, data models, OpenAPI, JSON Schema |
| [User-friendly, interoperable](./user-friendly.md) | 8–11: data, operations, flows, the API as a whole |
| [Constrained](./constrained.md) | 12–15: security, efficiency, context, changing an API |
| [Scaled and simplified](./scaled.md) | 16–19 and appendix A: decisions, OpenAPI reuse, linting, richer artifacts |

## How to read it

Each chapter section has three parts:

- **The book.** What the chapter recommends, in brief.
- **This API.** How the courses API follows it, with links to the chapters of this book that
  explain the design in full.
- **Departures.** Where the API does something else on purpose, and the reason. Some are open
  questions, marked as such.

## Where the API agrees with the book

The decisions that need judgement match the book closely:

- Plural resource paths, and methods that mean what HTTP says: a PUT that replaces, a PATCH that
  merges ([Resources and methods](../http/resources-and-methods.md)).
- Separate models for creation, replacement and modification.
- An incomplete course saves as a success, with `valid: false` and warnings
  ([Incomplete courses save, broken rules refuse](../http/incomplete-courses-save-broken-rules-refuse.md)).
- ETag and `If-Match` stop lost updates, and `Idempotency-Key` makes a create safe to retry. A
  save without `If-Match` answers 428, so a client tells "send the ETag" from "your body is wrong".
- Another institution's course answers 404, so ids cannot be probed.
- Every error is RFC 9457 Problem Details with a stable `code`, and every 500 is generic
  ([One error body](../http/one-error-body.md)).
- The list pages from the start. Adding paging to an unpaged list later is a breaking change, the
  book's exercise 15.4: a client of an unpaged list assumes it has everything, and silently
  misses courses once a page stops short.

## Departures

| Departure | Why | Chapter |
| --- | --- | --- |
| Create documents 404 and 412, which it never sends | Saves share one status table, so the documented statuses cannot drift from the sent ones. The descriptions say "Not sent by create" | 4 |
| `warnings` repeats `course.validationErrors`, and prerequisites keep extra fields | Both read back data the legacy system wrote | 5 |
| Only the first assessment or prerequisite violation is reported | Matches legacy on purpose | 9 |
| PUT requires `institutionId`, which the server knows | A different value answers 409 `INSTITUTION_MISMATCH`, which catches a client's mistake | 10 |
| No hypermedia, no split into several APIs | One resource and no generic clients | 11 |
| No OAuth scopes in the contract | The gateway and catalogue rights decide access | 12 |
| No bulk operations or field selection | Courses are saved one at a time, and a course is small | 13 |
| `valid` and `useExternalCode` stay booleans | They mirror fields legacy stores | 15 |
| No `components.responses` | The repetition is in generated output; the zod source has none | 17 |
| No Spectral or other OpenAPI linter | Spectral cannot read OpenAPI 3.2; `contract.test.ts` makes the general checks instead | 18 |

One task sits outside the design: before release, run the query in
[Legacy parity](../case-study/legacy-parity.md) against production. Any course it finds cannot be
sent back whole in a PUT until someone corrects it.
