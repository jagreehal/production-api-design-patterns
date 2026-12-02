---
title: "VALIDATION_FAILED"
summary: "The request is valid JSON but does not match the schema, and details.issues says where."
sidebar:
  order: 20
---

**Status:** `400 Bad Request`

A field, query parameter, path parameter or header does not match the contract: a wrong type, a value out of range, a missing required field. It also covers an `If-Match` that is not an ETag (a missing one is [PRECONDITION_REQUIRED](precondition-required.md)), a `cursor` the API did not issue, and a search with no `institutionId` from a token that covers several institutions. `details.issues` lists every problem, each with a dotted `path`.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/validation-failed",
  "title": "Bad Request",
  "status": 400,
  "detail": "The request is not valid",
  "code": "VALIDATION_FAILED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69",
  "details": {
    "issues": [
      {
        "path": "assessments.0.weight",
        "message": "Too small: expected number to be >=0"
      }
    ]
  }
}
```

**What to do.** Fix the request. Show each issue against its field if a person entered the data; `path` names the field. The contract in `apps/api/contracts/openapi.json` gives every rule.

**Retry?** No. Change the request first.
