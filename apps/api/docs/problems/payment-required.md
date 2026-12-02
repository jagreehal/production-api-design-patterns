---
title: "PAYMENT_REQUIRED"
summary: "The caller's institution is locked for non-payment, so every /v1 route refuses it."
sidebar:
  order: 40
---

**Status:** `402 Payment Required`

The token is valid, but the caller's institution is locked for an unpaid subscription. The legacy app answers the same way. While the lock lasts, every `/v1` route answers 402.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/payment-required",
  "title": "Payment Required",
  "status": 402,
  "detail": "Payment required",
  "code": "PAYMENT_REQUIRED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

**What to do.** Tell the user their institution's account needs attention. Nothing in the request can fix it.

**Retry?** No. It changes only when the institution pays and the lock is lifted.
