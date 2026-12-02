---
title: "Return failures as values"
summary: "Why core operations return a Result with a union of tagged errors instead of throwing, so the compiler knows every failure a caller can receive."
sidebar:
  order: 40
---

**First attempt.** The core throws, and the API catches.

```ts
try {
  return await courses.save(args);
} catch (e) {
  if (e instanceof CourseRejected) return problem(422, e);
  if (e instanceof CourseChanged) return problem(412, e);
  throw e; // forget one and it becomes a 500, and the compiler cannot tell you
}
```

`e` is `unknown`. Add a business rule next month and nothing fails to compile. `instanceof` also
breaks when two copies of the package end up in `node_modules`.

**What we kept.** Business operations return `Result<T, E>` (from
[awaitly](https://www.npmjs.com/package/awaitly)), where `E` is a union of tagged errors.

```ts
// packages/core/src/courses/index.ts
export type SaveCourse = (
  args: SaveCourseArgs,
) => Promise<Result<SaveCourseResult, SaveCourseError>>;

// packages/core/src/courses/errors.ts
export type SaveCourseError =
  | CourseRejected | CourseNotFound | InstitutionNotFound | InstitutionMismatch | CourseForbidden
  | CourseChanged | IdempotencyKeyReused | IdempotencyKeyInUse | DbError | UnexpectedError;
```

Inside the core, `saveCourse` runs as a workflow of steps. The first step that returns an error ends
the run, and a step that throws becomes `UnexpectedError`.

```ts
const result = await run({ findReplay, loadContext, checkHardRules, persist }, async (s) => {
  const replay = await s.findReplay(args);
  if (replay) return replay;
  const { existing, institution } = await s.loadContext(args);
  // ...derive the course, then:
  await s.checkHardRules({ course, institution });
  await s.persist({ course, isNew /* ... */ });
});
```

**Why.** A caller cannot touch `result.value` until it checks `result.ok`. The compiler knows every
error a caller can receive. The API depends on the *shape* (`{ ok, value }` or `{ ok, error }`,
and a string `type` on each error), so it never imports awaitly.
[Where awaitly stops](./core-results.md) records the full decision and the alternatives we
weighed.
