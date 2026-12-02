# Functional or classes

One operation, `getCourse`, written both ways so you can compare them. The core itself is
functional; these files are not exported and do not ship.

| | `functional/` | `classes/` |
| --- | --- | --- |
| Shape | `getCourse(args, { findCourse })` | `new CourseService(store).get(args)` |
| Dependencies | Each function declares only what it calls | The constructor takes what all methods need |
| Test setup | One fake function | The whole store (or a mock library) |
| Wiring | Bind once at the composition root (`createCourseStore`, `createCourses`) | `new` once at the composition root |
| Passing one operation on | `getCourse: core.courses.get` just works | `service.get` loses `this`; bind it or use arrow properties |
| Grouping | Optional: `Courses` is a convenience to pick from | Built in: the class is the group |

Both return the same `Result` and `GetCourseError`, so the API's error mapping is identical.
The difference is only where dependencies go.

Run them with the core's unit tests: `pnpm -C packages/core test`.
