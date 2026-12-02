---
title: "Resources and methods"
summary: "Why each HTTP method keeps the one meaning HTTP gives it: POST creates, PUT replaces, PATCH merges and GET reads or lists."
sidebar:
  order: 10
---

This part is about the HTTP surface a client sees: methods, status codes, the error body, and
the headers that make writes safe and reads cacheable. Each page is one decision, with the
requests and responses it produces.

**First attempt.** One `PUT /courses/:id` that merges whatever fields arrive. Legacy does this.

A client that sends `{ "previousCodes": [] }` cannot tell whether that clears the previous codes
or leaves them alone. Clearing a field takes a special value. Nobody can replace a whole course in
one request.

**What we kept.**

| Request | Meaning |
| --- | --- |
| `POST /v1/courses` | Create a course. `201` with the course. |
| `GET /v1/courses/{id}` | Read one course. |
| `PUT /v1/courses/{id}` | Replace the whole course. A field you leave out is cleared; lists become empty. |
| `PATCH /v1/courses/{id}` | Change the fields you send (JSON Merge Patch, RFC 7396). `null` clears a field; a list you send replaces the stored list. |
| `GET /v1/courses?identifier=&valid=&limit=&cursor=` | List an institution's courses a page at a time, optionally by identifier or `valid`. |

PUT accepts the body a GET returned, read-only fields included, and drops what it does not write.
Fields `/v1` does not expose (`enrolledCount`, `roomBookings`) survive a PUT.

**Why.** Each method has one meaning, the one HTTP gives it. You can send a GET's body back with
one field changed and get what you expect. PATCH matches legacy's PUT, which eases migration.
