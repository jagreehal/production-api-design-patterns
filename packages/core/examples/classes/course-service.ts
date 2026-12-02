/**
 * The same operation as a class, for comparison. Not exported from the core. The logic matches
 * src/courses/get-course.ts; what changes is where the dependencies go.
 */
import { err, ok } from 'awaitly';
import type { AsyncResult } from 'awaitly';
import { catalogueAccess } from '../../src/courses/access.ts';
import { CourseNotFound } from '../../src/courses/errors.ts';
import type { GetCourseError } from '../../src/courses/errors.ts';
import type { GetCourseArgs } from '../../src/courses/get-course.ts';
import type { CourseStore } from '../../src/courses/save-course.ts';
import type { Course } from '../../src/courses/schema.ts';

export class CourseService {
  // The constructor takes what every method needs between them: get uses one of the five.
  readonly #store: CourseStore;

  constructor(store: CourseStore) {
    this.#store = store;
  }

  async get(args: GetCourseArgs): AsyncResult<Course, GetCourseError> {
    const course = await this.#store.findCourse({ courseId: args.courseId });

    if (!course.ok) {
      return course;
    }

    return course.value && catalogueAccess(args.user, course.value.institutionId) !== 'none'
      ? ok(course.value)
      : err(new CourseNotFound({ courseId: args.courseId }));
  }

  // save(args) and update(args) would go here, using the rest of the store.
}
