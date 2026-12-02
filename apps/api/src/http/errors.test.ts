import {
  InstitutionMismatch,
  InstitutionNotFound,
  DbError,
  IdempotencyKeyInUse,
  IdempotencyKeyReused,
  CourseChanged,
  CourseForbidden,
  CourseNotFound,
  CourseRejected,
  UnexpectedError,
} from '@catalogue/core';
import type { SaveCourseError } from '@catalogue/core';
import { describe, expect, it } from 'vitest';
import { saveCourseProblem } from './errors.ts';

const cause = new Error('connection reset');
const violations = [{ code: 'DUPLICATE_CODE' as const, message: 'course code already used' }];

/**
 * The HTTP answer each save error should get, written out here rather than read from
 * SAVE_COURSE_STATUS: the compiler proves every error is mapped, this proves each mapping is right.
 * Keyed by every error type, so a new error does not compile until it has a row.
 */
const cases: Record<
  SaveCourseError['type'],
  { error: SaveCourseError; status: number; code: string; details?: unknown }
> = {
  CourseRejected: {
    error: new CourseRejected({ violations }),
    status: 422,
    code: 'COURSE_REJECTED',
    details: { violations },
  },
  CourseNotFound: { error: new CourseNotFound({ courseId: 't1' }), status: 404, code: 'NOT_FOUND' },
  InstitutionNotFound: {
    error: new InstitutionNotFound({ institutionId: 'c1' }),
    status: 422,
    code: 'INSTITUTION_NOT_FOUND',
  },
  InstitutionMismatch: {
    error: new InstitutionMismatch({ courseId: 't1', institutionId: 'c1' }),
    status: 409,
    code: 'INSTITUTION_MISMATCH',
  },
  CourseForbidden: {
    error: new CourseForbidden({ institutionId: 'c1' }),
    status: 403,
    code: 'FORBIDDEN',
  },
  CourseChanged: {
    error: new CourseChanged({ courseId: 't1', version: 'v1' }),
    status: 412,
    code: 'COURSE_CHANGED',
  },
  IdempotencyKeyReused: {
    error: new IdempotencyKeyReused({ key: 'k1' }),
    status: 422,
    code: 'IDEMPOTENCY_KEY_REUSED',
  },
  IdempotencyKeyInUse: {
    error: new IdempotencyKeyInUse({ key: 'k1' }),
    status: 409,
    code: 'IDEMPOTENCY_KEY_IN_USE',
  },
  DbError: {
    error: new DbError({ operation: 'findCourse' }, { cause }),
    status: 500,
    code: 'INTERNAL_ERROR',
  },
  UnexpectedError: {
    error: new UnexpectedError({ cause }),
    status: 500,
    code: 'INTERNAL_ERROR',
  },
};

describe('saveCourseProblem', () => {
  it.each(Object.entries(cases))('%s answers its documented status and code', (_type, row) => {
    const problem = saveCourseProblem(row.error);

    expect(problem.status).toBe(row.status);
    expect(problem.code).toBe(row.code);
    expect(problem.details).toEqual(row.details);
  });

  it('keeps the cause of an unexpected error off the institution message', () => {
    const problem = saveCourseProblem(cases.UnexpectedError.error);

    expect(problem.message).not.toContain('connection reset');
    expect(problem.cause).toBe(cause);
  });
});
