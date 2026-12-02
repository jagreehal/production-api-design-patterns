---
title: 'Scaled and simplified (chapters 16–19, appendix A)'
summary: Which of the book's practices for many APIs pay off for one API and one team, from decision records to automated guidelines.
sidebar:
  order: 50
---

The book's last part is for organisations with many APIs. This API keeps only what pays off for
one API run by one team.

## 16. Design decisions and guidelines

**The book.** Make each decision when it is needed, with effort to match its reach. Prefer your
own trusted past decisions, then outside standards. Record significant decisions with context,
options and outcome. Keep guidelines even when working alone, as recipes with a reason for each
rule.

**This API.**
- [Where awaitly stops](../code/core-results.md) is a full decision record: question, decision,
  alternatives and rules.
- [Uniqueness](../consistency/uniqueness.md) and [Data contract](../consistency/data-contract.md) weigh options.
- [Legacy parity](../case-study/legacy-parity.md) treats the legacy app's tests as trusted past
  decisions.
- [Conventions](../contract/conventions.md) gathers the guidelines on one page, each with its
  reason and where it is enforced, ready for the next domain.

## 17. Optimizing the OpenAPI document

**The book.** Define each schema once and reuse it with `$ref`. Put shared parameters, headers
and responses under `components`. Balance reuse against readability.

**This API.**
- The source is zod. Every course field is defined once, in `courseFields`.
- `Course`, `CourseResponse` and `Problem` are shared schemas; `ETag` and `Location` are
  shared headers, and `InstitutionId` a shared parameter.
- Request and response models are apart on purpose: the response tolerates data legacy wrote,
  and the request does not.

**Departures.** No `components.responses`. The repetition is in generated output, and the
source has none to remove.

## 18. Automating guidelines

**The book.** Lint the OpenAPI document as an automated version of the guidelines. Give every
rule a reason and a message saying how to fix it. Run the linter in CI.

**This API.** `apps/api/src/http/contract.test.ts` is a small linter, run in CI on every pull
request (`.github/workflows/ci.yml`). It checks the house rules (an operationId and key
responses on every course operation, every status a save can answer, 400 wherever there is input,
declared chain headers, no fallback schema names, the committed contract matching the code) and
the general ones any OpenAPI linter makes (named security schemes, an https server, a description
on every operation, every 4xx and 5xx as `application/problem+json`).

**Departures.** No Spectral or Redocly. Spectral cannot read OpenAPI 3.2, which express-zod-api
writes, so its general rules are tests instead. Check a linter supports 3.2 before adding one.

## 19. Enriching the design artifacts

**The book.** Provide an overview, concepts and use cases. Make schemas precise with ranges,
patterns and enums. Give realistic examples and check them against the schemas. Use operationIds
that suit code generation. Build mocks only if they earn their keep.

**This API.**
- `info.description` gives an overview of authentication, errors, lists, concurrency, retries
  and compatibility.
- The autocatalog site puts together the API reference, these guides, a state chart of
  `saveCourse` generated from its code, and an MCP endpoint.
- Examples sit on ids, `If-Match`, `Idempotency-Key`, `ETag`, `Location`, the main course
  fields, and the 400 and 422 error bodies. Field examples go on the field with
  `.meta({ examples })`, because object-level meta is lost when a route calls `.extend()`.
- Every operation has an `operationId` that works for code generation.
- `pnpm dev:memory` runs the API against seeded in-memory data, which serves as the prototype.

## Appendix A

The book's solutions repeat points covered above: the major version in the path and in
`info.version`, `Location` on 201, reusable components, and guidelines as recipes.
