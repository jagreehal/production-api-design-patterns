/**
 * The functional style is the real core: `getCourse` and `findCourse` live in src/. This file only
 * shows the wiring a composition root does (createCourseStore and createCourses do the same for
 * every operation).
 */
import { getCourse } from '../../src/courses/get-course.ts';
import type { GetCourseArgs } from '../../src/courses/get-course.ts';
import { findCourse } from '../../src/courses/store.ts';
import type { CourseStoreDeps } from '../../src/courses/store.ts';

/** Bind the store function to the connection, then the operation to the store function. */
export function wireGetCourse(
  deps: CourseStoreDeps,
): (args: GetCourseArgs) => ReturnType<typeof getCourse> {
  return (args) => getCourse(args, { findCourse: (a) => findCourse(a, deps) });
}
