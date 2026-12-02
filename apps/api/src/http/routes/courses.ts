import type { Routing } from 'express-zod-api';
import { requestCtx } from 'autotel';
import { z } from 'zod';
import {
  FIND_COURSES_LIMIT,
  Uuid,
  SOFT_RULES,
  savedOutcome,
  courseVersion,
  warningsOf,
} from '@catalogue/core';
import type {
  FindCourses,
  GetCourse,
  SaveCourse,
  SaveCourseArgs,
  UpdateCourse,
} from '@catalogue/core';
import type { SharedDeps } from './shared.ts';
import {
  ApiProblem,
  SAVE_COURSE_STATUSES,
  findCoursesProblem,
  saveCourseProblem,
} from '../errors.ts';
import { signedInFactories } from '../factories.ts';
import {
  CourseBody,
  CourseChangesBody,
  CourseView,
  toCourseChanges,
  toCourseInput,
  toCourseView,
} from '../course-contract.ts';

/** One field per core function the handlers call, not the core's whole `Courses` group. */
export type CourseDeps = SharedDeps & {
  saveCourse: SaveCourse;
  updateCourse: UpdateCourse;
  getCourse: GetCourse;
  findCourses: FindCourses;
};

const CourseResponse = z
  .object({
    course: CourseView,
    warnings: z
      .array(
        z
          .object({
            code: z
              .string()
              .describe(
                `The soft rule: ${Object.keys(SOFT_RULES).join(', ')}. New rules may add codes; OTHER is a message stored by an older legacy version.`,
              ),
            message: z
              .string()
              .describe('The legacy wording, as stored in course.validationErrors.'),
          })
          .meta({ id: 'Warning' }),
      )
      .describe(
        'Soft rules the course breaks. The course was saved, with valid: false; branch on code, not on message.',
      ),
  })
  .meta({ id: 'CourseResponse' });

const CourseIdParams = z.object({
  id: Uuid.describe('The course id, as returned in course.id.').meta({
    id: 'CourseId',
    examples: ['0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f'],
  }),
});

const FindCoursesQuery = z.object({
  institutionId: Uuid.optional()
    .describe(
      "The institution whose catalogue to list. Defaults to the token's institution; required for a token that covers several. The caller needs rights on it.",
    )
    .meta({ id: 'SearchInstitutionId', examples: ['0193a1f0-2b3c-7d4e-8f5a-6b7c8d9e0f1a'] }),
  identifier: z
    .string()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Only courses with this code or previous code (case and separators ignored: cs-101 finds CS101), or this external code, matched exactly.',
    )
    .meta({ id: 'Identifier', examples: ['CS101'] }),
  valid: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .describe('Only complete courses (true), or only incomplete ones (false): the drafts list.')
    .meta({ id: 'Valid', examples: ['false'] }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(FIND_COURSES_LIMIT.max)
    .optional()
    .describe(
      `Courses per page, 1-${FIND_COURSES_LIMIT.max}. Default ${FIND_COURSES_LIMIT.default}.`,
    )
    .meta({ id: 'Limit', examples: [25] }),
  cursor: z
    .string()
    .max(512)
    .optional()
    .describe("The previous page's next. Opaque: send it back as it came.")
    .meta({ id: 'Cursor' }),
});

const FindCoursesResponse = z
  .object({
    courses: z.array(CourseView),
    next: z
      .string()
      .nullable()
      .describe(
        'The cursor for the next page, or null on the last page. A list is only complete once next is null.',
      ),
  })
  .meta({ id: 'FindCoursesResponse' });

/** A search with no institutionId, from a token that names none (an API key for several). */
/**
 * A save without If-Match: 428 Precondition Required (RFC 6585), not a validation 400, so a
 * client can tell "send the ETag" from "your body is wrong".
 */
const preconditionRequired = () =>
  new ApiProblem({
    status: 428,
    code: 'PRECONDITION_REQUIRED',
    message: 'Send the ETag from your last read of this course as If-Match',
  });

/** The If-Match version, or the 428 a save without one answers. */
const requireIfMatch = (ifVersion: string | undefined): string => {
  if (ifVersion === undefined) {
    throw preconditionRequired();
  }

  return ifVersion;
};

const institutionRequired = () =>
  new ApiProblem({
    status: 400,
    code: 'VALIDATION_FAILED',
    message: 'The request is not valid',
    details: {
      issues: [
        { path: 'institutionId', message: 'Required for a token that covers several institutions' },
      ],
    },
  });

/**
 * An entity tag as clients send it back: `"1717200000000"`. If-Match compares strongly (RFC 9110
 * 13.1.1), so a weak tag never matches: it becomes a version no course has, and the save answers 412.
 */
const IfMatch = z
  .string()
  .regex(/^(W\/)?"\d+"$/, 'must be the ETag from your last read of this course')
  .transform((tag) => (tag.startsWith('W/') ? 'weak' : tag.slice(1, -1)))
  .describe(
    'The ETag header from your last GET or save of this course. Required: without it the save answers 428 PRECONDITION_REQUIRED. If the course was saved since (by anyone, through /v1 or the legacy API), the request answers 412 COURSE_CHANGED and nothing is written: GET it again, reapply your change, and retry.',
  )
  .meta({ id: 'IfMatch', examples: ['"1717200000000"'] });

const IdempotencyKey = z
  .string()
  .regex(/^[\w.:-]{1,128}$/, 'must be 1-128 letters, digits, or _ . : -')
  .optional()
  .describe(
    'A fresh key (a UUID) per course you create. A retry with the same key and body returns the first result instead of creating a duplicate; the same key with a different body answers 422 IDEMPOTENCY_KEY_REUSED. Keys last 24 hours.',
  )
  .meta({ id: 'IdempotencyKey', examples: ['0b9d6f0e-6c1e-4f0a-9a57-2f1d3c4b5a69'] });

const ETAG_AND_RULES =
  "The response carries the course's new ETag header; send it as If-Match on your next PUT or PATCH. Every rule is checked before anything is written: a hard rule answers 422 COURSE_REJECTED with each violation in details.violations, and nothing is saved. A soft rule (no course code, no title, no assessments outside a training provider) saves the course with valid: false and lists the rule in warnings. The course, its history entry and a course.saved event are written in one transaction.";

/** A save's result as the response, with the request span told which way it went. */
const respond = (
  result: Awaited<ReturnType<SaveCourse>>,
  mode: SaveCourseArgs['mode'],
  setVersion: (version: string) => void,
) => {
  if (!result.ok) {
    throw saveCourseProblem(result.error);
  }

  const { course, isNew, replayed = false } = result.value;
  // [request-context] Which way the save went, on the request span.
  requestCtx.setAttributes({
    'course.id': course.id,
    'course.outcome': savedOutcome({ isNew, replayed, mode }),
    'course.valid': course.valid,
  });
  setVersion(courseVersion(course));

  return { course: toCourseView(course), warnings: warningsOf(course.validationErrors) };
};

/** `/v1/courses`. Handlers parse nothing by hand and hold no business rules. */
export function courseRoutes(deps: CourseDeps): Routing {
  const { ok: authed, created: authedCreated } = signedInFactories(deps.authenticate);

  const traceparent = () => {
    const value = deps.traceparent();

    return value === undefined ? {} : { traceparent: value };
  };

  const createCourse = authedCreated.build({
    method: 'post',
    tag: 'Courses',
    operationId: 'createCourse',
    summary: 'Create a course',
    description: `Creates a course for the institution named in institutionId. The caller needs Edit rights on that institution's catalogue (or to be its admin); otherwise 403. A new course sent without credits takes the institution's default. Send an Idempotency-Key so a retried request cannot create a second course. ${ETAG_AND_RULES}`,
    // 400: the body failed validation; 413: over the body limit; 415: not JSON. Success and 401
    // come from the result handler and auth.
    statusCode: [400, 413, 415, ...SAVE_COURSE_STATUSES],
    input: CourseBody.extend({ 'idempotency-key': IdempotencyKey }),
    output: CourseResponse,
    handler: async ({ input: { 'idempotency-key': idempotencyKey, ...body }, ctx }) => {
      const created = respond(
        await deps.saveCourse({
          courseId: deps.newId(),
          input: toCourseInput(body),
          user: ctx.user,
          mode: 'create',
          ...(idempotencyKey !== undefined && { idempotencyKey }),
          ...traceparent(),
        }),
        'create',
        ctx.setVersion,
      );

      ctx.setLocation(`/v1/courses/${created.course.id}`);

      return created;
    },
  });

  const replaceCourse = authed.build({
    method: 'put',
    tag: 'Courses',
    operationId: 'replaceCourse',
    summary: 'Replace a course',
    description: `Replaces the whole course with the body. Every field the body leaves out is cleared: lists become empty and optional values are removed, so send the course as GET returned it, with your changes. To change only some fields, use PATCH. Fields /v1 does not expose (enrolledCount, roomBookings) are kept. If-Match is required. ${ETAG_AND_RULES}`,
    statusCode: [400, 413, 415, 428, ...SAVE_COURSE_STATUSES], // invalid body; over the limit; not JSON; no If-Match
    input: CourseBody.extend(CourseIdParams.shape).extend({ 'if-match': IfMatch.optional() }),
    output: CourseResponse,
    handler: async ({ input: { id, 'if-match': ifVersion, ...body }, ctx }) =>
      respond(
        await deps.saveCourse({
          courseId: id,
          input: toCourseInput(body),
          user: ctx.user,
          mode: 'replace',
          ifVersion: requireIfMatch(ifVersion),
          ...traceparent(),
        }),
        'replace',
        ctx.setVersion,
      ),
  });

  const updateCourse = authed.build({
    method: 'patch',
    tag: 'Courses',
    operationId: 'updateCourse',
    summary: 'Update some fields of a course',
    description: `Changes the fields the body names and keeps every other stored value, lists included. A list that is sent replaces the stored list whole (send all the previousCodes you want, not just a new one). null clears a nullable field. This is how the legacy API's PUT behaves. If-Match is required. ${ETAG_AND_RULES}`,
    statusCode: [400, 413, 415, 428, ...SAVE_COURSE_STATUSES], // invalid body; over the limit; not JSON; no If-Match
    input: CourseChangesBody.extend(CourseIdParams.shape).extend({
      'if-match': IfMatch.optional(),
    }),
    output: CourseResponse,
    handler: async ({ input: { id, 'if-match': ifVersion, ...changes }, ctx }) =>
      respond(
        await deps.updateCourse({
          courseId: id,
          changes: toCourseChanges(changes),
          user: ctx.user,
          ifVersion: requireIfMatch(ifVersion),
          ...traceparent(),
        }),
        'update',
        ctx.setVersion,
      ),
  });

  const getCourse = authed.build({
    method: 'get',
    tag: 'Courses',
    operationId: 'getCourse',
    summary: 'Get a course',
    description:
      'Returns the course and its ETag header; send the ETag as If-Match when you save it. A course of another institution, or one the caller has no catalogue rights to read, answers 404 like a missing one, so ids cannot be probed.',
    statusCode: [400, 404, 500], // 400: the id failed validation
    input: CourseIdParams,
    output: z.object({ course: CourseView }).meta({ id: 'GetCourseResponse' }),
    handler: async ({ input: { id }, ctx }) => {
      requestCtx.setAttribute('course.id', id);
      const result = await deps.getCourse({ courseId: id, user: ctx.user });

      // getCourse's errors (CourseNotFound, DbError) are a subset of a save's: one mapping serves both.
      if (!result.ok) {
        throw saveCourseProblem(result.error);
      }

      ctx.setVersion(courseVersion(result.value));

      return { course: toCourseView(result.value) };
    },
  });

  const findCourses = authed.build({
    method: 'get',
    tag: 'Courses',
    operationId: 'findCourses',
    summary: 'Find courses by identifier',
    description: `An institution's courses, oldest first, a page at a time: follow next until it is null. Filter by identifier (code, previous code or external code) to get a course's id when you hold one of its identifiers, or by valid=false for the drafts list. No match is an empty list, not 404. A caller with no rights on the institution answers 403.`,
    statusCode: [400, 403, 500], // 400: the query failed validation
    input: FindCoursesQuery,
    output: FindCoursesResponse,
    handler: async ({ input: { institutionId, ...query }, ctx }) => {
      const institution = institutionId ?? Uuid.safeParse(ctx.user.institutionId).data;

      if (institution === undefined) {
        throw institutionRequired();
      }

      const result = await deps.findCourses({
        ...query,
        institutionId: institution,
        user: ctx.user,
      });

      if (!result.ok) {
        throw findCoursesProblem(result.error);
      }

      requestCtx.setAttribute('courses.found', result.value.courses.length);

      return {
        courses: result.value.courses.map((course) => toCourseView(course)),
        next: result.value.next ?? null,
      };
    },
  });

  return {
    get: findCourses,
    post: createCourse,
    ':id': { get: getCourse, put: replaceCourse, patch: updateCourse },
  };
}
