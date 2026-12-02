---
title: "Verify every token in the service"
summary: "Why the service checks every token signature itself instead of trusting a header the gateway sets, and how it blocks algorithm confusion."
sidebar:
  order: 20
---

**First attempt.** Trust a header the gateway sets after it checks the token.

Anything that reaches the pod (another service, a misrouted request) can then forge that header
and become any user.

**What we kept.** The service verifies the token's signature itself, with jose, in the core
(`packages/core/src/auth.ts`), so the CLI and the web app check tokens the same way.

- Two issuers during the migration: an identity provider signing RS256 (issuer and audience
  checked) and legacy's HS256 secret.
- Each key accepts only its own algorithm, so the RSA public key can never verify an HS256 token
  (algorithm confusion), and `alg: none` fails.
- `exp` is required. Legacy's MFA step token, which has no user id, is refused.
- The token comes from the `Authorization` header or legacy's `token` header, never the query
  string, because URLs land in logs.

**Why.** Only a signature proves who called. Tests cover each attack above.
