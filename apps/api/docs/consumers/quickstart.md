---
title: "Quickstart"
summary: "How to get a token, call the API for the first time and pick the institution a request acts for."
sidebar:
  order: 10
---

This part of the book is for a developer calling the API rather than building it. The examples
use curl and `fetch`; any HTTP client works the same way.

## Base URL

| Environment | Base URL |
| --- | --- |
| Local (`pnpm --filter @catalogue/api dev`) | `http://localhost:3001` |
| Production (an example host) | `https://api.course-catalogue.example` |

Every course operation sits under `/v1`. The contract is served at `/openapi.json` and committed
as `apps/api/contracts/openapi.json`; generate a client from it if you prefer.

## A token for local calls

The API takes a bearer token. Locally, `dev-token` signs one with the secret `pnpm dev` verifies
with, for one institution, valid for eight hours:

```sh
TOKEN=$(pnpm -s --filter @catalogue/api dev-token <institutionId>)
```

`-s` keeps pnpm's own output out of the variable. By default the token has Edit rights on the
institution's catalogue. `--right View` (or `Approval`, `None`) gives other rights, and `--admin`
makes the user the institution's admin. Use a View token to see what a read-only caller gets.

`pnpm --filter @catalogue/api dev:memory` starts the server on an in-process database, seeded,
and prints each course id with its institution id, so you have ids to use straight away.

## The first call

```sh
curl -i http://localhost:3001/v1/courses/<courseId> \
  -H "Authorization: Bearer $TOKEN"
```

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
ETag: "1717200000000"
Cache-Control: private, no-cache
x-request-id: 4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69

{ "course": { "id": "0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f", "code": "CS101", "valid": true, ... } }
```

The same in TypeScript:

```ts
const BASE = 'http://localhost:3001';

const response = await fetch(`${BASE}/v1/courses/${courseId}`, {
  headers: { authorization: `Bearer ${token}` },
});

if (!response.ok) {
  throw new Error(`${response.status}: ${JSON.stringify(await response.json())}`);
}

const { course } = await response.json();
const etag = response.headers.get('etag'); // keep it: a save needs it back
```

Three headers on that first answer matter:

- `ETag` is the course's version. You send it back as `If-Match` when you save, as
  [Safe writes](safe-writes.md) explains.
- `x-request-id` identifies this request in our logs and traces. Every error body repeats it as
  `requestId`.
- `Cache-Control: private, no-cache` means you may keep the copy, but must revalidate it. Send the
  ETag as `If-None-Match` and an unchanged course answers `304` with no body
  ([Caching](../http/caching.md)).

Without a token, or with one the API does not trust, every course operation answers `401
UNAUTHORIZED` ([UNAUTHORIZED](../problems/unauthorized.md)).

## Tokens for several institutions

A user's token usually names one institution, and every request acts for it. A token for an API
key that covers several institutions names none, so each request says which one it acts for in
the `institutionid` header:

```sh
curl http://localhost:3001/v1/courses/<courseId> \
  -H "Authorization: Bearer $TOKEN" \
  -H "institutionid: 0193a1f0-2b3c-7d4e-8f5a-6b7c8d9e0f1a"
```

The header counts only when the token names no institution and the institution is one the user
belongs to; the user then has their rights in that institution. Otherwise it is ignored, and a
token with no institution sees no courses. A search from such a token must also send
`institutionId` in the query, or it answers `400 VALIDATION_FAILED` on `institutionId`
([Lists and paging](lists-and-paging.md)). `dev-token` always names an institution, so you do not
need the header locally.

**Why a header.** The legacy app already uses `institutionid`, and the integrations that hold these
keys already send it. The header says who the caller acts as; it never overrides a token that
names its institution, so it cannot widen what a user may see.
