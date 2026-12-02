---
title: "Lists and paging"
summary: "How to read a whole list a page at a time, why a client must follow next until it is null, and which filters narrow a list."
sidebar:
  order: 20
---

`GET /v1/courses` returns an institution's courses, oldest first, a page at a time:

```json
{ "courses": [ { "id": "0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f", "code": "CS101", ... } ], "next": "eyJ0IjoxNzE3..." }
```

`next` is the cursor for the following page. On the last page it is `null`.

## Read every page

```ts
async function allCourses(base: string, token: string, query: Record<string, string> = {}) {
  const courses = [];
  let cursor: string | null = null;

  do {
    const params = new URLSearchParams({ ...query, ...(cursor !== null && { cursor }) });
    const response = await fetch(`${base}/v1/courses?${params}`, {
      headers: { authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      throw new Error(`${response.status}: ${JSON.stringify(await response.json())}`);
    }

    const page = await response.json();
    courses.push(...page.courses);
    cursor = page.next;
  } while (cursor !== null);

  return courses;
}
```

With curl, pass the cursor back as it came:

```sh
curl "http://localhost:3001/v1/courses?limit=50" -H "Authorization: Bearer $TOKEN"
curl "http://localhost:3001/v1/courses?limit=50&cursor=<next>" -H "Authorization: Bearer $TOKEN"
```

## Do not stop early

A list is complete only once `next` is `null`. A short page or an empty page does not mean the
end; only `next` says so. A client that stops after the first page works in a test institution
with a dozen courses, then silently misses courses in a real one.

The cursor is opaque. Send it back exactly as it came; do not build or edit one. A cursor the API
did not issue answers `400 VALIDATION_FAILED` on `cursor`. Paging is keyset (creation time, then
id), so a course added while you page is neither skipped nor repeated, and a late page costs what
the first one does. The design is in [Finding a course](../http/finding-a-course.md).

## Filters

| Query parameter | Effect |
| --- | --- |
| `institutionId` | The institution to list. Defaults to the token's; required for a token that covers several. |
| `identifier` | Courses with this code or previous code (case and separators ignored: `cs-101` finds `CS101`), or this external code, matched exactly. |
| `valid` | `true` for complete courses only, `false` for incomplete ones (the drafts list). |
| `limit` | Courses per page, 1 to 100. Default 25. |
| `cursor` | The previous page's `next`. |

To find a course's id when you hold its code, search by identifier. No match is
`200 { "courses": [], "next": null }`, not a 404: a search that finds nothing has succeeded.

```ts
const [course] = await allCourses(BASE, token, { identifier: 'cs-101' });
```

A caller with no rights on the institution gets `403 FORBIDDEN`. A list has no single version,
so it carries no `ETag`; read the course itself before you save it.
