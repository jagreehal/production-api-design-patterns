---
title: "Refusals leave a record"
summary: "Why every 401, 402 and 403 writes a log line, because trace sampling would otherwise hide an attack."
sidebar:
  order: 70
---

**First attempt.** Log 5xx errors. Trust tracing for the rest.

A typical production setup keeps every error trace, every slow trace, and 10% of the rest. A 401
or 403 is not an error trace, so 90% of refused requests vanish. A sweep of guessed tokens, or of
another institution's ids, leaves almost nothing to find.

**What we kept.** Every 401, 402 and 403 writes one `security.denied` log line: the code, the
request id, the method, the path (never the query string), and whether a token was present. Log
lines bypass trace sampling. A test checks the line exists and never contains the token.

**Why.** You cannot respond to an attack you cannot see.
