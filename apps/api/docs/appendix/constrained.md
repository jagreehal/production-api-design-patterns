---
title: 'Constrained (chapters 12–15)'
summary: How the courses API handles the book's constraints of security, efficiency, legacy context and change without breaking clients.
sidebar:
  order: 40
---

## 12. A secure API

**The book.** Expose only the data and operations users need. Check every id against the caller,
because an unguessable id is not access control. Make writes conditional and block replays. Keep
secrets out of URLs. Use 401 for a bad token, 403 when the caller could fix the problem, and 404
when a resource's existence must stay hidden. A 500 is generic, with a reference to look it up.

**This API.**
- `CourseView` returns only the fields it names, so legacy-only fields like `enrolledCount`
  never leave the service.
- No catalogue rights answers 404; read rights without Edit answer 403; a create for an
  institution the caller cannot edit answers 403 before the institution is looked up. See
  [Who sees what](../security/who-sees-what-404-403-and-402.md).
- `If-Match` is required on PUT and PATCH. `Idempotency-Key` is scoped to the user and
  fingerprinted against the body.
- Tokens come only from headers, and a 401 carries `WWW-Authenticate: Bearer`.
- A 500 says only "Internal error" with a `requestId`
  ([Errors that tell an attacker nothing](../security/errors-that-tell-an-attacker-nothing.md)).
- The 403 and the 404 each say in the contract who gets them.

**Departures.** No OAuth scopes in the contract. The gateway decides which routes a caller
reaches, and catalogue rights (View, Approval, Edit) already split read from write. Revisit if
third parties get tokens. See [Gateway and Node](../security/gateway-and-node.md).

## 13. An efficient API

**The book.** Sort out HTTP first: compression, HTTP/2, rate limits (429 with `Retry-After`).
Set a caching policy. Use ETags with `If-None-Match` to answer 304. Prefer PATCH with JSON Merge
Patch's media type. Paginate lists.

**This API.**
- TLS, rate limits and compression belong to the gateway (`gateway/kong.yml`), and Node's 1 MB
  body limit is a backstop. The gateway's 429 and `Retry-After` are documented on every course
  operation; its body is the gateway's, not `Problem`.
- `Cache-Control: private, no-cache` with `Vary: Authorization`: shared caches keep nothing, a
  client's own copy is revalidated each time, and `GET /v1/courses/{id}` answers 304 to a
  matching `If-None-Match`. Express's automatic ETag is off, so the only ETag is the course's
  version. See [Caching](../http/caching.md).
- PATCH accepts `application/merge-patch+json` with merge-patch semantics: a field left out is
  kept, `null` clears it, a list replaces the stored list.
- `GET /v1/courses` pages with an opaque cursor (`limit` 1–100, default 25), keyset on
  creation time then id, so a page never skips or repeats a course added meanwhile.

The media type matters more than it looks. If the JSON parser reads only `application/json`, a
merge-patch body reaches the route empty, and the save writes the course unchanged and answers
200: the client's change is lost without an error. `requireJson` in
`apps/api/src/http/security.ts` reads merge-patch as JSON and answers 415 to any other body type
([Accept JSON and nothing else](../security/accept-json-and-nothing-else.md)).

**Departures.** No bulk operations or field selection. Courses are saved one at a time, and a
course is small.

## 14. Adapting to the context

**The book.** Before bending the design, find out which constraints come from consumers,
providers and legacy systems, and challenge them. Keep ids URL-safe. Use 202 with polling or
webhooks for slow work. Choose an event-driven style for internal consumers.

**This API.**
- Legacy runs beside `/v1` on the same data. The legacy `token` and `institutionid` headers
  are accepted, PATCH mirrors legacy's PUT, the view tolerates data legacy wrote, and PUT keeps
  the fields `/v1` does not expose. See [Legacy parity](../case-study/legacy-parity.md).
- `course.saved` goes out through a transactional outbox
  ([One transaction](../consistency/one-transaction-course-history-event.md)).
- Saves are small and synchronous, so there is no 202.

## 15. Modifying an API

**The book.** Choose a versioning scheme on day one: the major version in the path and SemVer in
`info.version`. Know what breaks a client: removing or renaming an output, a new required
input, a new status or enum value. Check every change in CI. Choose shapes that can grow: objects
at the root, lists of objects, enums over booleans. Deprecate with the `deprecated` flag and
`Sunset`.

**This API.**
- The path carries `/v1` and `info.version` is `1.0.0`; each addition is a minor bump.
- `autocatalog check --base-ref` fails a pull request that breaks `/v1` unless it carries the
  `breaking-change` label.
- Every response body is an object, `warnings` is a list of objects, and error `code` is an
  open string.
- The list pages from the start. Adding paging later is a breaking change (the book's exercise
  15.4): existing clients would take the first page for the whole list.
- Deprecation adds `Deprecation` (RFC 9745) beside `Sunset`.
- Events and the stored shape have their own SemVer gate ([Data contract](../consistency/data-contract.md)).

See [Versions and compatibility](../contract/compatibility.md) and the
[compatibility policy](../contract/compatibility.md).

**Departures.** `valid` and `useExternalCode` stay booleans. They mirror fields legacy stores.
