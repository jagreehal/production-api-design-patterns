import { err, ok } from 'awaitly';
import type { AsyncResult } from 'awaitly';
import { catalogueAccess } from './access.ts';
import type { CatalogueUser } from './access.ts';
import { CourseNotFound } from './errors.ts';
import type { GetCourseError } from './errors.ts';
import type { FindCourse } from './save-course.ts';
import type { Uuid, Course } from './schema.ts';

export type GetCourseArgs = { courseId: Uuid; user: CatalogueUser };

export type GetCourseDeps = { findCourse: FindCourse };

/** A course the user may read. CourseNotFound for a missing course and for one the user cannot see alike. */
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
