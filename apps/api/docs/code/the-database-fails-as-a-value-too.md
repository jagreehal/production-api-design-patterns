---
title: "The database fails as a value too"
summary: "Why store functions catch their own exceptions and return DbError, so a failure is visible in the signature and a throw always means a bug."
sidebar:
  order: 60
---

**First attempt.** Store functions return a promise of data and let database errors throw.

```ts
export type FindCourse = (args: { courseId: Uuid }) => Promise<Course | undefined>;
```

The type says nothing about failure. A `Promise` rejection has no type, so "Postgres is down" and "a
stored row the schema cannot read" both look like a bug in `saveCourse`.

**What we kept.** Infrastructure catches its own exceptions and returns `DbError`.

```ts
// packages/core/src/courses/store.ts
const dbCall = <T>(operation: string, call: () => Promise<T>) =>
  tryAsync(call, (cause) => new DbError({ operation }, { cause }));

export const findCourse = (args: { courseId: Uuid }, { db }: CourseStoreDeps) =>
  dbCall('findCourse', async () => {
    const rows = await db.select().from(courses).where(eq(courses.id, args.courseId));
    const [course] = await withChildren(db, rows); // assessments, prerequisites; Course.parse
    return course;
  });
```

`writeCourse` goes one step further. A stale version, a taken idempotency key and a code another save took
meanwhile are outcomes the workflow handles (`ok('stale')`, `ok('duplicate-key')`,
`ok('conflict')`), so only a real database failure becomes `DbError`.

**Why.** You can see each failure in the signature, and the HTTP mapping turns `DbError` into a
500 with a generic message. A throw anywhere in a workflow means a bug. Each store function is
also `fn(args, deps)`, and `createCourseStore` does nothing except bind them to the connection.
