---
title: "FORBIDDEN"
summary: "The caller is known but lacks the rights for this institution's catalogue."
sidebar:
  order: 50
---

**Status:** `403 Forbidden`

The caller may not do this to this institution's catalogue: a save without Edit rights, a create for an institution the caller has no Edit rights on, or a search of an institution the caller has no rights on. The API answers 403 only where the caller already knows the institution exists; otherwise it answers 404 ([Who sees what](../security/who-sees-what-404-403-and-402.md)).

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/forbidden",
  "title": "Forbidden",
  "status": 403,
  "detail": "You do not have edit rights to this institution's catalogue",
  "code": "FORBIDDEN",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Check that the request acts for the right institution, or ask an admin of the institution for the rights.

**Retry?** No. Rights do not change between retries.
