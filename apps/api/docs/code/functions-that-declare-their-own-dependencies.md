---
title: "Functions that declare their own dependencies"
summary: "Why each core operation is a plain fn(args, deps) whose deps name only what it calls, instead of a method on a service class."
sidebar:
  order: 20
---

**First attempt.** A service class takes everything it might need in its constructor.

```ts
class CourseService {
  constructor(private readonly store: CourseStore) {} // five store functions
  get(args: GetCourseArgs) {
    return this.store.findCourse({ courseId: args.courseId });
  }
  // save(), update() use the other four
}

// the test for get() must still build a whole CourseStore
const service = new CourseService(mock<CourseStore>());
```

`get` calls one store function, and its test has to supply five. Pass `service.get` to a router and
`this` goes missing at runtime.

**What we kept.** Each operation is a plain function, `fn(args, deps)`, and its `deps` type names
only what it calls.

```ts
// packages/core/src/courses/get-course.ts
export type GetCourseDeps = { findCourse: FindCourse };

export async function getCourse(
  args: GetCourseArgs,
  deps: GetCourseDeps,
): AsyncResult<Course, GetCourseError> {
  const course = await deps.findCourse({ courseId: args.courseId });
  if (!course.ok) {
    return course;
  }
  // A course the caller cannot see answers like a missing one, so ids cannot be probed.
  return course.value && catalogueAccess(args.user, course.value.institutionId) !== 'none'
    ? ok(course.value)
    : err(new CourseNotFound({ courseId: args.courseId }));
}

// its test supplies one function
await getCourse({ courseId, user }, { findCourse: () => Promise.resolve(ok(course)) });
```

**Why.** The signature tells you what the function touches. Tests stay one line of setup. A
function has no `this` to lose. `packages/core/examples/` holds
the same operation written both ways, with runnable tests for each, so you can compare them
yourself.
