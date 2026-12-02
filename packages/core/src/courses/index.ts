/**
 * The courses core: one call binds the store's functions, and every caller (HTTP, a worker, a legacy bridge)
 * gets the same operations. Each operation stays a plain `fn(args, deps)` underneath, so tests
 * call it with mock store functions directly.
 *
 * `Courses` is what the composition root picks functions from. A consumer declares the bound
 * function it calls (`{ getCourse: GetCourse }`), never the whole group.
 */
import type { Result } from 'awaitly';
import type { GetCourseError, SaveCourseError } from './errors.ts';
import { findCourses } from './find-courses.ts';
import type {
  CoursePage,
  FindCoursesArgs,
  FindCoursesDeps,
  FindCoursesError,
} from './find-courses.ts';
import { getCourse } from './get-course.ts';
import type { GetCourseArgs, GetCourseDeps } from './get-course.ts';
import { saveCourse } from './save-course.ts';
import type { SaveCourseArgs, SaveCourseDeps, SaveCourseResult } from './save-course.ts';
import type { Course } from './schema.ts';
import { updateCourse } from './update-course.ts';
import type { UpdateCourseArgs } from './update-course.ts';

/** Create or replace a course: every rule, then one transaction. */
export type SaveCourse = (
  args: SaveCourseArgs,
) => Promise<Result<SaveCourseResult, SaveCourseError>>;

/** Change some fields of a course and keep the rest, through the same rules and transaction. */
export type UpdateCourse = (
  args: UpdateCourseArgs,
) => Promise<Result<SaveCourseResult, SaveCourseError>>;

/** A course the user may read; CourseNotFound when missing or not theirs. */
export type GetCourse = (args: GetCourseArgs) => Promise<Result<Course, GetCourseError>>;

/** A page of an institution's courses, filtered by identifier or validity; CourseForbidden without rights on it. */
export type FindCourses = (args: FindCoursesArgs) => Promise<Result<CoursePage, FindCoursesError>>;

export type Courses = { save: SaveCourse; update: UpdateCourse; get: GetCourse; find: FindCourses };

/** Every store function the operations need, between them. */
export type CoursesDeps = SaveCourseDeps & GetCourseDeps & FindCoursesDeps;

export function createCourses(deps: CoursesDeps): Courses {
  return {
    save: (args) => saveCourse(args, deps),
    update: (args) => updateCourse(args, deps),
    get: (args) => getCourse(args, deps),
    find: (args) => findCourses(args, deps),
  };
}
