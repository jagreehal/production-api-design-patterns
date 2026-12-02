import type { ZodError } from 'zod';
import type { FindCoursesError, SaveCourseError } from '@catalogue/core';
import type { ErrorStatus } from './factories.ts';

/**
 * An answer the API gives instead of the resource. The ResultHandler adds the request id and
 * sends it; handlers throw it when the core returns an error.
 */
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  /** What went wrong underneath, for the span and the log. Never sent to the client. */
  constructor(problem: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    cause?: unknown;
  }) {
    super(problem.message, { cause: problem.cause });
    this.name = 'ApiProblem';
    this.status = problem.status;
    this.code = problem.code;
    this.details = problem.details;
  }
}

/**
 * Every saveCourse error's HTTP status, written once. `satisfies` makes it exhaustive: a new
 * error stops this compiling until it has a status. The mapping below reads it, and the routes
 * build their documented status codes from it, so the docs cannot drift from what is sent.
 * Shape problems are 400; rule failures are 422.
 */
export const SAVE_COURSE_STATUS = {
  CourseRejected: 422,
  CourseNotFound: 404,
  InstitutionNotFound: 422,
  InstitutionMismatch: 409,
  CourseForbidden: 403,
  CourseChanged: 412,
  IdempotencyKeyReused: 422,
  IdempotencyKeyInUse: 409,
  DbError: 500,
  UnexpectedError: 500,
} as const satisfies Record<SaveCourseError['type'], ErrorStatus>;

export type SaveCourseStatus = (typeof SAVE_COURSE_STATUS)[SaveCourseError['type']];

/**
 * Every status a save can answer with, for an endpoint's `statusCode`. One list for create and
 * replace: which errors each mode can reach is control flow the types do not carry, so create
 * also documents a 412 it never sends. A documented status that cannot happen is harmless; a
 * missing one is the bug this prevents.
 */
export const SAVE_COURSE_STATUSES: Array<SaveCourseStatus> = [
  ...new Set(Object.values(SAVE_COURSE_STATUS)),
];

/**
 * One exhaustive mapping from domain errors to HTTP. A plain switch on the core's `type` tag, so
 * the API needs no awaitly at runtime; the `never` check fails the build on an unmapped error.
 */
export function saveCourseProblem(error: SaveCourseError): ApiProblem {
  switch (error.type) {
    case 'CourseRejected':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.CourseRejected,
        code: 'COURSE_REJECTED',
        message: error.message,
        details: { violations: error.violations },
      });
    case 'CourseNotFound':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.CourseNotFound,
        code: 'NOT_FOUND',
        message: `Course ${error.courseId} not found`,
      });
    case 'InstitutionNotFound':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.InstitutionNotFound,
        code: 'INSTITUTION_NOT_FOUND',
        message: `Institution ${error.institutionId} not found`,
      });
    case 'InstitutionMismatch':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.InstitutionMismatch,
        code: 'INSTITUTION_MISMATCH',
        message: `Course ${error.courseId} belongs to another institution`,
      });
    case 'CourseForbidden':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.CourseForbidden,
        code: 'FORBIDDEN',
        message: "You do not have edit rights to this institution's catalogue",
      });
    case 'CourseChanged':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.CourseChanged,
        code: 'COURSE_CHANGED',
        message: `Course ${error.courseId} changed since you read it. Fetch it again, then retry.`,
      });
    case 'IdempotencyKeyReused':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.IdempotencyKeyReused,
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'This Idempotency-Key was used for a different request',
      });
    case 'IdempotencyKeyInUse':
      return new ApiProblem({
        status: SAVE_COURSE_STATUS.IdempotencyKeyInUse,
        code: 'IDEMPOTENCY_KEY_IN_USE',
        message: 'A request with this Idempotency-Key is in progress. Retry it shortly.',
      });
    case 'DbError':
    case 'UnexpectedError':
      // The cause goes to telemetry (redacted); the client gets the generic message.
      return new ApiProblem({
        status: SAVE_COURSE_STATUS[error.type],
        code: 'INTERNAL_ERROR',
        message: 'Internal error, please try again or contact support',
        cause: error.cause,
      });
    default: {
      const unmapped: never = error;
      throw new Error(`Unmapped save error: ${String(unmapped)}`);
    }
  }
}

/** A search's errors. It is a read, so its 403 does not speak of edit rights. */
export function findCoursesProblem(error: FindCoursesError): ApiProblem {
  switch (error.type) {
    case 'CourseForbidden':
      return new ApiProblem({
        status: 403,
        code: 'FORBIDDEN',
        message: "You do not have rights to this institution's catalogue",
      });
    case 'InvalidCursor':
      return new ApiProblem({
        status: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is not valid',
        details: { issues: [{ path: 'cursor', message: 'Not a cursor this API issued' }] },
      });
    case 'DbError':
      return saveCourseProblem(error);
    default: {
      const unmapped: never = error;
      throw new Error(`Unmapped find error: ${String(unmapped)}`);
    }
  }
}

export const validationProblem = (error: ZodError): ApiProblem =>
  new ApiProblem({
    status: 400,
    code: 'VALIDATION_FAILED',
    message: 'The request is not valid',
    details: {
      issues: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    },
  });
