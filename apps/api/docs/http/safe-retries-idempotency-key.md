---
title: "Safe retries: Idempotency-Key"
summary: "How an Idempotency-Key on POST makes a retried create return the first result instead of a duplicate course."
sidebar:
  order: 70
---

**First attempt.** Retry a POST that timed out.

The first request may have succeeded. The retry creates a second copy of the course, and
enrolments split across both.

**What we kept.** Send `Idempotency-Key` with a fresh UUID per course you create.

- A retry with the same key and the same body returns the first result.
- The same key with a different body answers `422 IDEMPOTENCY_KEY_REUSED`.
- A retry that arrives while the first request runs answers `409 IDEMPOTENCY_KEY_IN_USE`.
- Keys are scoped to the user and last 24 hours.

**Why.** It turns "did my create work?" into "send it again". The key is scoped to the user, so
one user cannot replay another's request.
