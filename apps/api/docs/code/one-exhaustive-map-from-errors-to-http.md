---
title: "One exhaustive map from errors to HTTP"
summary: "How a compiler-checked status table and a switch with a never check turn every core error into exactly one documented HTTP status."
sidebar:
  order: 70
---

**First attempt.** A switch with a `default` that answers 500.

```ts
switch (error.type) {
  case 'CourseRejected': return problem(422, ...);
  case 'CourseNotFound': return problem(404, ...);
  default: return problem(500, ...); // CourseLocked, added later, lands here silently
}
```

**What we kept.** A status table the compiler checks for completeness, and a switch with a
`never` check.

```ts
// apps/api/src/http/errors.ts
export const SAVE_COURSE_STATUS = {
  CourseRejected: 422,
  CourseNotFound: 404,
  InstitutionNotFound: 422,
  InstitutionMismatch: 409,
  CourseForbidden: 403,
  CourseChanged: 412,
  IdempotencyKeyReused: 422,
  IdempotencyKeyInUse: 409,
  DbError: 500,
  UnexpectedError: 500,
} as const satisfies Record<SaveCourseError['type'], ErrorStatus>;

export function saveCourseProblem(error: SaveCourseError): ApiProblem {
  switch (error.type) {
    case 'CourseRejected':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.CourseRejected,
        code: 'COURSE_REJECTED',
        message: error.message,
        details: { violations: error.violations },
      });
    // ...one case per error
    default: {
      const unmapped: never = error; // a new error type fails the build here
      throw new Error(`Unmapped save error: ${String(unmapped)}`);
    }
  }
}
```

Add `CourseLocked` to the core and `tsc` fails in two places: the table lacks a key, and the switch
lacks a case. `ErrorStatus` holds only error statuses, so a `200` does not compile.

**Why.** The table is data, so the routes build their documented statuses from it
(`SAVE_COURSE_STATUSES`). The documented statuses and the statuses sent come from one source. The
switch lets TypeScript narrow each error, so a case can read `error.violations`. The compiler
proves you handled every error. It cannot tell `409` from `422`, so `errors.test.ts` lists the
expected status, code and details for every error type by hand.
