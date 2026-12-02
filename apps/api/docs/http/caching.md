---
title: "Caching"
summary: "Why every response is private, no-cache and varies on Authorization, and how a course's own ETag gives clients a 304."
sidebar:
  order: 80
---

**First attempt.** Leave Express's defaults: an ETag on every GET (a hash of the body) and no
`Cache-Control`.

Browsers and shared proxies may then store catalogue data, and the search response carries an
ETag that means nothing. The obvious fix, `no-store` everywhere, is safe but forbids any copy, so
only a client that keeps one by hand can use a 304.

**What we kept.**

- `Cache-Control: private, no-cache` and `Vary: Authorization` on every response. Responses carry
  an institution's catalogue.
- Express's automatic ETag is off (`app.disable('etag')`). The only ETag is a course's version.
- `GET /v1/courses/{id}` answers `304` when `If-None-Match` matches.

**Why.** `private` keeps shared caches (proxies, CDNs) out. `no-cache` lets the client keep a copy
but makes it revalidate every time, so it never shows stale data, and any ordinary HTTP cache, a
browser's included, sends `If-None-Match` and gets the `304` without the body. `Vary:
Authorization` stops a cache handing one caller's answer to another.
