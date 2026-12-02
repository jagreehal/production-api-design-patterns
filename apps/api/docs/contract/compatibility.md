---
title: "Compatibility: what /v1 promises"
summary: "Which changes /v1 can take without breaking clients, what clients must tolerate, how anything is removed, and how CI enforces it."
sidebar:
  order: 30
---

**First attempt.** `/v1` in the path, `info.version: 2.0.0` in the document (because this is the
second API), and no written promise.

Two numbers then disagree about the version, and a client has no way to know which changes it
must survive.

**What we kept.** A written policy, below, that applies from the first release. `/v1` has no
clients yet, so breaking changes are still free. Its short form is also in the contract's
`info.description`, where client developers read it.

**Why.** Shapes that grow (objects, lists of objects, open code sets) let `/v1` evolve without
breaking anyone. Changes like `warnings` from strings to objects, or `institution_id` to
`institutionId`, cost nothing before the first release and break clients after it, so make them
early.

## Versions

- The path carries the major version: `/v1`.
- `info.version` in `contracts/openapi.json` is the contract's SemVer, and its major matches the
  path: `1.0.0`.
  - Bump the minor for an addition.
  - Bump the patch for wording.
  - A major bump means a new path, `/v2`.
- The deployed service has its own version (its image tag), which is a separate number.

## What /v1 can add

These stay in `/v1` (a minor bump of `info.version`), because a client written to the rules below
keeps working:

- a new operation, or a new optional query, header or body field;
- a new field in a response;
- a new error `code`, a new hard-rule violation `code` or a new warning `code`;
- a new value in a documented list of codes.

## What clients must tolerate

- Fields they don't know: ignore them, and on PUT send back what GET returned.
- `code` values they don't know: handle the error by its HTTP status, and a warning as "the course
  is incomplete".
- `detail` text changing: branch on `code` (or `type`), never on `detail`.
- A 429 from the gateway: wait the `Retry-After` seconds and retry. Its body is the gateway's
  own, not `Problem`.

## What breaks, and goes to /v2

- removing or renaming a field, an operation or a code;
- a new required input, or a stricter rule on an existing input;
- a field changing its type or meaning;
- a status changing for the same situation.

## Removing something

1. Mark it `deprecated: true` in the contract, and say in its description what replaces it.
2. Answer every request that uses it with a `Deprecation` header (RFC 9745) saying since when, a
   `Sunset` header (RFC 8594) giving the date it goes, and a `Link` with `rel="deprecation"`
   pointing at the notice. Announce the date at least three months ahead.
3. Remove it in `/v2`, or in `/v1` once no client calls it, which the traces show.

The headers are for an operation or a parameter, which a request uses. A response field is not
something a request asks for, so it gets only step 1. That is the case for the one deprecated
item: `validationErrors` on a course is `deprecated: true` in favour of the save's `warnings`,
which carry a code, and no header is sent for it.

## How the build enforces it

- `contract.test.ts` fails when the committed contract no longer matches the code (see
  [Generate the OpenAPI document, then test it](./generate-the-openapi-document-then-test-it.md)).
  Every contract change is therefore a reviewed diff.
- `autocatalog check --base-ref` compares the contract with the base branch in CI
  (`.github/workflows/ci.yml`) and fails the pull request on a breaking change. A deliberate
  break, before the first release or on the way to `/v2`, needs the `breaking-change` label on the
  pull request, so it is a decision someone made rather than an accident.
- Events and stored rows have their own gate: see [Data contract](../consistency/data-contract.md).
