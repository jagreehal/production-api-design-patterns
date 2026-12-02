import type { Result } from 'awaitly';
import type { CatalogueUser } from './access.ts';
import type { SaveCourseError } from './errors.ts';
import { getCourse } from './get-course.ts';
import { saveCourse } from './save-course.ts';
import type { SaveCourseDeps, SaveCourseResult } from './save-course.ts';
import type { Uuid, CourseInput } from './schema.ts';

/** The fields a partial update changes. A field left out (or undefined) keeps its stored value, lists included. */
export type CourseChanges = { [K in keyof CourseInput]?: CourseInput[K] | undefined };

export type UpdateCourseArgs = {
  courseId: Uuid;
  changes: CourseChanges;
  user: CatalogueUser;
  /** The version the caller last read (HTTP If-Match). A different stored version fails the save. */
  ifVersion?: string;
  now?: Date;
  traceparent?: string;
};

/**
 * Change some fields of a course, keeping the rest: the legacy PUT's behaviour, as PATCH.
 * Lays the changes over the stored course's institution fields, then saves that full input through
 * saveCourse, so every rule, the history patch, the event and the version check are the same as
 * a replace. saveCourse reads the course again in its transaction path, and `ifVersion` (or the
 * store's own version check) refuses the save if it changed in between.
 */
export async function updateCourse(
  args: UpdateCourseArgs,
  deps: SaveCourseDeps,
): Promise<Result<SaveCourseResult, SaveCourseError>> {
  // Missing and not-yours answer alike (CourseNotFound), so ids cannot be probed.
  const existing = await getCourse({ courseId: args.courseId, user: args.user }, deps);

  if (!existing.ok) {
    return existing;
  }

  const { changes, ...rest } = args;

  // Undefined means "not sent", never "clear it": null clears a nullable field.
  const sent = Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  );

  // Stored values are taken as they are: a legacy value the input schema would refuse (a
  // negative duration) must not block a change to another field.
  const input: CourseInput = { ...existing.value, ...sent };

  return saveCourse({ ...rest, input, mode: 'update' }, deps);
}
