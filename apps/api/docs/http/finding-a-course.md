---
title: "Finding a course"
summary: "Why a client that holds only a course code needs a search, and how the list pages with an opaque keyset cursor from the first release."
sidebar:
  order: 20
---

**First attempt.** Ship create, read and update. A client gets an id from its own POST.

An integration that holds a course code (an enrolment or timetabling system, say) has no way to
learn a course's id, so it cannot use `/v1` at all. This gap is easy to miss until a design review
walks through each use case and asks where every input comes from.

**What we kept.**

```http
GET /v1/courses?institutionId=0193a1f0-2b3c-7d4e-8f5a-6b7c8d9e0f1a&identifier=cs-101

200 { "courses": [ { "id": "0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f", "code": "CS101", ... } ], "next": null }
```

- The identifier matches a course code or previous code ignoring case and separators (`cs-101`
  finds `CS101`); both are stored upper case without them. External codes match exactly.
- No match answers `200 { "courses": [], "next": null }`. A search that finds nothing has succeeded.
- A caller with no rights on the institution gets `403`. The `institutionId` came from the
  caller, so the answer reveals nothing new.
- `institutionId` defaults to the token's institution; a token that covers several must send it,
  or gets `400 VALIDATION_FAILED` on `institutionId`.
- Without `identifier` it is the institution's whole list, and `valid=false` is the admin app's
  Drafts list.
- Oldest first, a page at a time: `limit` 1–100 (default 25), and `next` is the `cursor` for the
  next page. A list is only complete once `next` is null. The cursor is opaque; one the API did
  not issue answers `400 VALIDATION_FAILED` on `cursor`.
- Paging is keyset on creation time, then id (`listCourses` in
  `packages/core/src/courses/store.ts`), so a page never skips or repeats a course added
  meanwhile, and page 50 costs what page 1 does.
- The list pages even though an identifier search matches a handful. Adding a cursor later is a
  breaking change: a client of an unpaged list assumes it has every
  course, and would silently miss the rest once a page stopped short.
- The response carries no ETag. A list has no single version.

**Why.** Each operation's output should feed the next one's input. Search gives you the id that
GET, PUT and PATCH need.
