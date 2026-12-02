---
title: "Inject functions, not groups"
summary: "Why a route names each core function it calls instead of taking a bundle, so its needs read off its type and its tests stub one function."
sidebar:
  order: 30
---

**First attempt.** The routes take the core's `Courses` object.

```ts
export type CourseDeps = SharedDeps & { courses: Courses }; // save, update, get

// a test of GET must stub save and update too
createApp({
  courses: {
    save: () => Promise.reject(new Error('not reached')),
    update: () => Promise.reject(new Error('not reached')),
    get: () => Promise.resolve(ok(course)),
  },
});
```

That reproduces the class problem one level up: a bundle of functions arrives where one would do.

**What we kept.** A route's deps name each function it calls. The core still binds them in one
place (`createCourses`), and the composition root picks what each consumer needs.

```ts
// apps/api/src/http/routes/courses.ts
export type CourseDeps = SharedDeps & {
  saveCourse: SaveCourse;
  updateCourse: UpdateCourse;
  getCourse: GetCourse;
  findCourses: FindCourses;
};
```

**Why.** You can read a consumer's needs off its type. `createCourses` stays as a convenience for
wiring, and nothing downstream depends on the bundle's shape. Two domains cannot clash on a
name either: `saveCourse` and, say, `saveProgramme` would sit side by side in one `RoutingDeps`.
