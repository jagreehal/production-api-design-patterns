---
title: "Handling errors"
summary: "How to read the error body, which field to branch on, and which errors a client should retry."
sidebar:
  order: 40
---

Every error this service sends has one shape: RFC 9457 Problem Details, as
`application/problem+json`.

```json
{
  "type": "https://jagreehal.github.io/production-api-design-patterns/problems/course-changed",
  "title": "Precondition Failed",
  "status": 412,
  "detail": "Course 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f changed since you read it. Fetch it again, then retry.",
  "code": "COURSE_CHANGED",
  "requestId": "4f1c9a2e-0b7d-4c1e-9a57-2f1d3c4b5a69"
}
```

| Member | Use it for |
| --- | --- |
| `code` | Branching. Stable within `/v1`. |
| `type` | The same as `code`, as a URI. It resolves to the page in [Problem types](../problems/index.md) that describes the error. |
| `status` | The HTTP status, repeated. |
| `title` | The status's reason phrase. |
| `detail` | Showing to a person, or logging. Its wording may change; never parse it. |
| `requestId` | Support. |
| `details` | Data: `issues` on `VALIDATION_FAILED`, `violations` on `COURSE_REJECTED`. Absent otherwise. |

## Branch on code, not detail

```ts
const problem = await response.json();

switch (problem.code) {
  case 'COURSE_CHANGED':
    return reloadAndReapply();
  case 'COURSE_REJECTED':
    return showViolations(problem.details.violations);
  case 'VALIDATION_FAILED':
    return showFieldErrors(problem.details.issues); // [{ path: 'assessments.0.weight', message }]
  default:
    return byStatus(response.status, problem);
}
```

`code` is an open set. New codes may appear within `/v1` without a new version, so always keep a
`default` that falls back to the status: an unknown 4xx is a request to fix, an unknown 5xx is
ours. Take data from `details` (a clash names the other course in `violations[].courseId`), never
from text cut out of `detail`.

## Quote the requestId

Every response carries `x-request-id`, and every error body repeats it as `requestId`. It is the
key to that request in our logs and traces. Log it with every error you record, and show it
wherever a user might copy it into a support request. A `500` says only "Internal error, please
try again or contact support"; the cause is in our trace, under that id.

## What to retry

| Status and code | Retry? | How |
| --- | --- | --- |
| `500 INTERNAL_ERROR`, any other 5xx, a network error or timeout | Yes | With backoff. A POST only with an `Idempotency-Key`. |
| `429` (from the gateway) | Yes | After the `Retry-After` seconds. The body is the gateway's, not Problem Details. |
| `409 IDEMPOTENCY_KEY_IN_USE` | Yes | Shortly, with the same key and body. The first request is still running. |
| `412 COURSE_CHANGED` | Not as sent | Read the course again, reapply the change, then save. |
| Every other 4xx | No | The same request gets the same answer. Fix the request, the data or the token. |

Retry a few times at most, with exponential backoff, so a struggling service is not flooded:

```ts
const retryable = (status: number, code?: string) =>
  status >= 500 || status === 429 || code === 'IDEMPOTENCY_KEY_IN_USE';

const delayMs = (response: Response, attempt: number) =>
  Number(response.headers.get('retry-after') ?? 0) * 1000 || 2 ** attempt * 200;
```

A retried PUT or PATCH that answers `412` may mean your first attempt succeeded; see
[Safe writes](safe-writes.md). A `401` means the token is missing, expired or not trusted: get a
new one and send the request again once; do not loop.

The design behind the body is in [One error body](../http/one-error-body.md) and
[Status codes that mean one thing](../http/status-codes-that-mean-one-thing.md).
