import { err, ok } from 'awaitly';
import type { AsyncResult } from 'awaitly';
import { z } from 'zod';
import { catalogueAccess } from './access.ts';
import { normaliseCode } from './rules.ts';
import type { CatalogueUser } from './access.ts';
import { CourseForbidden, InvalidCursor } from './errors.ts';
import type { DbError } from './errors.ts';
import { Uuid } from './schema.ts';
import type { Course } from './schema.ts';

/** The most courses one page holds, and how many a caller gets without asking. */
export const FIND_COURSES_LIMIT = { max: 100, default: 25 } as const;

/** Where a page ends: the last course's creation time (0 when legacy stored none) and id. */
const Position = z.object({ at: z.number().int().nonnegative(), id: Uuid });

export type Position = z.infer<typeof Position>;

/**
 * One page of an institution's courses, oldest first (creation time, then id), after `after`.
 * `identifiers`: only courses whose code, a previous code or the external code is one of them.
 * `valid`: only complete (true) or incomplete (false) courses.
 */
export type ListCourses = (args: {
  institutionId: Uuid;
  identifiers?: ReadonlyArray<string> | undefined;
  valid?: boolean | undefined;
  after?: Position | undefined;
  limit: number;
}) => AsyncResult<Array<Course>, DbError>;

export type FindCoursesArgs = {
  institutionId: Uuid;
  /** A code, previous code or external code. Omitted: every course. */
  identifier?: string | undefined;
  valid?: boolean | undefined;
  /** 1 to FIND_COURSES_LIMIT.max. */
  limit?: number | undefined;
  /** The `next` of the page before. */
  cursor?: string | undefined;
  user: CatalogueUser;
};

/** A page, and the cursor for the one after it: undefined on the last page. */
export type CoursePage = { courses: Array<Course>; next: string | undefined };

export type FindCoursesDeps = { listCourses: ListCourses };

/** Every way findCourses can fail. */
export type FindCoursesError = CourseForbidden | InvalidCursor | DbError;

/**
 * The values an identifier is matched as. Codes and previous codes are stored normalised
 * (upper case, no separators), so `cs-101` also finds `CS101`; external codes are stored as sent.
 */
export const identifierValues = (identifier: string): Array<string> => [
  ...new Set([identifier, normaliseCode(identifier)]),
];

/** Opaque to callers, so the store can change how it pages without breaking a client. */
const encodeCursor = (course: Course): string =>
  Buffer.from(
    JSON.stringify({
      at: course['createdAt'] instanceof Date ? course['createdAt'].getTime() : 0,
      id: course.id,
    } satisfies Position),
  ).toString('base64url');

const decodeCursor = (cursor: string): Position | undefined => {
  try {
    return Position.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    return undefined;
  }
};

/** A page of one institution's courses. A caller with no rights on the institution is refused. */
export async function findCourses(
  args: FindCoursesArgs,
  deps: FindCoursesDeps,
): AsyncResult<CoursePage, FindCoursesError> {
  if (catalogueAccess(args.user, args.institutionId) === 'none') {
    return err(new CourseForbidden({ institutionId: args.institutionId }));
  }

  const after = args.cursor === undefined ? undefined : decodeCursor(args.cursor);

  if (args.cursor !== undefined && after === undefined) {
    return err(new InvalidCursor({ cursor: args.cursor }));
  }

  const limit = Math.min(args.limit ?? FIND_COURSES_LIMIT.default, FIND_COURSES_LIMIT.max);

  // One more than the page: if it comes back, there is a next page, without a count query.
  const listed = await deps.listCourses({
    institutionId: args.institutionId,
    identifiers: args.identifier === undefined ? undefined : identifierValues(args.identifier),
    valid: args.valid,
    after,
    limit: limit + 1,
  });

  if (!listed.ok) {
    return listed;
  }

  const courses = listed.value.slice(0, limit);
  const last = courses.at(-1);

  return ok({
    courses,
    next: listed.value.length > limit && last !== undefined ? encodeCursor(last) : undefined,
  });
}
