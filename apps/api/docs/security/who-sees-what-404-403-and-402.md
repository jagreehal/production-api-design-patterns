---
title: "Who sees what: 404, 403 and 402"
summary: "How to choose between 404, 403 and 402 so that each refusal tells callers only what they already know."
sidebar:
  order: 30
---

**First attempt.** `403 Forbidden` for any course the caller may not access.

A 403 confirms the course exists. A script can then walk ids and map another institution's
catalogue.

**What we kept.**

- No rights on the course's institution: **404**, the same answer as a missing course.
- Read rights without Edit: **403**. The caller can already see the course, so 403 reveals
  nothing and tells them what to fix.
- Create checks rights before looking the institution up, so a 403 never says whether an
  institution exists.
- An institution locked for an unpaid subscription: **402**, as legacy answers. Legacy signs
  `lockedForNonPayment` into the token. A user schema that drops that field would let a locked
  institution read and write courses through `/v1`, so the check reads it explicitly.

Access lives in one pure function, `catalogueAccess(user, institutionId)`, which returns `none`,
`read` or `write`: Edit (registrars) writes, View (teachers) and Approval (the curriculum
committee) read, an institution admin writes, and a student never sees the catalogue. It lives in
`packages/core/src/courses/access.ts` and uses a `Map` for rights, so a right named `constructor`
finds nothing.

**Why.** Each status gives the caller exactly the information they already have. The 402 shows a
risk specific to a second API on shared data: every rule the old API enforces needs a deliberate
decision in the new one.
