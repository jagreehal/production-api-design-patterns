---
title: "Safe writes"
summary: "How to create a course that a retry cannot duplicate, choose between PUT and PATCH, and save without overwriting someone else's change."
sidebar:
  order: 30
---

Writes take JSON (`application/json`, or `application/merge-patch+json` on PATCH). Any other
body answers `415`. Every save returns the course, its new `ETag`, and a list of `warnings`.

## Create: send an Idempotency-Key

A request that times out may still have succeeded. If you retry a plain POST, you may create the
course twice. Send a fresh key per course you create, and the same key on every retry of that
create:

```sh
curl -i -X POST http://localhost:3001/v1/courses \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 0b9d6f0e-6c1e-4f0a-9a57-2f1d3c4b5a69" \
  -d '{"institutionId":"0193a1f0-2b3c-7d4e-8f5a-6b7c8d9e0f1a","code":"CS101","title":"Introduction to Algorithms"}'
```

```ts
async function createCourse(body: object) {
  const key = crypto.randomUUID(); // once per course, reused on every retry

  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${BASE}/v1/courses`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
    }).catch(() => undefined); // a network error: it may or may not have landed

    // On a create, a 409 is only IDEMPOTENCY_KEY_IN_USE.
    const retry =
      response === undefined || response.status >= 500 || [409, 429].includes(response.status);

    if (!retry || attempt === 5) {
      return response;
    }

    await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 200));
  }
}
```

The rules:

- The same key with the same body answers `201` with the course the first request created, as it
  is now. Nothing is created twice.
- The same key with a different body answers `422 IDEMPOTENCY_KEY_REUSED`. A key names one request.
- A retry that arrives while the first is still running answers `409 IDEMPOTENCY_KEY_IN_USE`. Wait
  and retry with the same key.
- Keys are 1 to 128 letters, digits, or `_ . : -`; a UUID fits. They are scoped to your user and
  last 24 hours.

A `201` carries `Location: /v1/courses/{id}` and the course's `ETag`. The design is in
[Safe retries: Idempotency-Key](../http/safe-retries-idempotency-key.md).

## PUT replaces, PATCH changes

| | PUT | PATCH |
| --- | --- | --- |
| Body | The whole course | Only the fields you change |
| A field you leave out | Cleared; lists become empty | Kept |
| `null` | Not needed: leave the field out | Clears a nullable field |
| A list you send | Replaces the stored list | Replaces the stored list whole |

PUT suits a client that holds the whole course: send back what GET returned, with your changes.
Read-only fields in the body are ignored. PATCH follows JSON Merge Patch (RFC 7396) and suits a
client that changes one thing:

```sh
curl -X PATCH http://localhost:3001/v1/courses/<courseId> \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/merge-patch+json" \
  -H 'If-Match: "1717200000000"' \
  -d '{"title":"Algorithms I"}'
```

A list in a PATCH is not appended to. To add a previous code, send every previous code you want
kept. See [Resources and methods](../http/resources-and-methods.md).

## Read, change, save: ETag and If-Match

PUT and PATCH require `If-Match`: the `ETag` from your last read or save of that course. If anyone
saved the course since (through `/v1` or the legacy app), the save answers `412 COURSE_CHANGED`
and writes nothing. Read again, reapply your change to the fresh copy, and save again:

```ts
async function updateCourse(id: string, change: (course: Course) => Partial<Course>) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const read = await fetch(`${BASE}/v1/courses/${id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const { course } = await read.json();

    const saved = await fetch(`${BASE}/v1/courses/${id}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/merge-patch+json',
        'if-match': read.headers.get('etag') ?? '',
      },
      body: JSON.stringify(change(course)),
    });

    if (saved.status !== 412) {
      return saved;
    }
  }

  throw new Error('The course keeps changing; ask the user to review it');
}
```

Reapply the change, not the old body: sending the stale copy again would overwrite the other
person's work, which is the lost update `If-Match` exists to stop. If the change depends on what a
person saw, show them the fresh course instead of retrying automatically.

Three details:

- A save without `If-Match` answers `428 PRECONDITION_REQUIRED` and writes nothing
  ([PRECONDITION_REQUIRED](../problems/precondition-required.md)). It is not a 400, so a client
  can tell "send the ETag" from "your body is wrong".
- `If-Match` must be the strong ETag exactly as the server sent it (`"1717200000000"`, quotes
  included). A weak one (`W/"..."`) never matches and answers `412`.
- A PUT or PATCH that timed out may have landed. Retrying it with the same `If-Match` then answers
  `412`, because your own save moved the version. Read the course and check whether your change is
  there before you reapply it.

The design is in [Lost updates: ETag and If-Match](../http/lost-updates-etag-and-if-match.md).

## Saved, but incomplete: valid and warnings

A save can succeed with a course that is not finished. A missing code, title or assessments (the
soft rules) still saves, with `valid: false` and a warning per rule:

```json
{
  "course": { "id": "0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f", "valid": false, "validationErrors": ["A title is required"] },
  "warnings": [{ "code": "TITLE_REQUIRED", "message": "A title is required" }]
}
```

Treat it as a success and show the warnings to the user. Branch on `warnings[].code`, not on the
message, and ignore codes you do not know: new rules may add them. A broken hard rule (a duplicate
code, weights that do not total 100) is not a warning: it answers `422 COURSE_REJECTED` and saves
nothing. See [Incomplete courses save; broken rules refuse](../http/incomplete-courses-save-broken-rules-refuse.md).
