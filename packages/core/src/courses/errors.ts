import { TaggedError, UnexpectedError } from 'awaitly';

/** Part of SaveCourseError, so exported with it: callers (and their tests) need not import awaitly. */
export { UnexpectedError };

/**
 * One broken rule. `code` is what parity checks and the /v1 API compare; `message` is the exact
 * legacy wording, so the legacy route can return it unchanged. `courseId` names the other course
 * on a clash, so a caller need not parse it out of the message.
 */
export type Violation = { code: ViolationCode; message: string; courseId?: string };

export type ViolationCode =
  | 'EXTERNAL_CODE_NOT_ALLOWED'
  | 'DUPLICATE_EXTERNAL_CODE'
  | 'DUPLICATE_CODE'
  | 'CODE_MATCHES_PREVIOUS_CODE'
  | 'DUPLICATE_PREVIOUS_CODE'
  | 'PREVIOUS_CODE_MATCHES_CODE'
  | 'DUPLICATE_ASSESSMENT'
  | 'INVALID_ASSESSMENT'
  | 'INVALID_PREREQUISITE'
  | 'DUPLICATE_PREREQUISITE'
  | 'WEIGHTS_MUST_TOTAL_100';

/** A hard rule failed: nothing was written. */
export class CourseRejected extends TaggedError('CourseRejected', {
  message: (p: { violations: Array<Violation> }) => p.violations.map((v) => v.message).join(', '),
}) {}

export class CourseNotFound extends TaggedError('CourseNotFound', {
  message: (p: { courseId: string }) => `Course ${p.courseId} not found`,
}) {}

export class InstitutionNotFound extends TaggedError('InstitutionNotFound', {
  message: (p: { institutionId: string }) => `Institution ${p.institutionId} not found`,
}) {}

/** The course belongs to another institution than the request says. */
export class InstitutionMismatch extends TaggedError('InstitutionMismatch', {
  message: (p: { courseId: string; institutionId: string }) =>
    `Course ${p.courseId} does not belong to institution ${p.institutionId}`,
}) {}

/** The caller may see the institution's catalogue but not change it, or not reach it at all. */
export class CourseForbidden extends TaggedError('CourseForbidden', {
  message: (p: { institutionId: string }) =>
    `No right to change institution ${p.institutionId}'s courses`,
}) {}

/** Someone saved the course after the caller read it: their copy is stale. */
export class CourseChanged extends TaggedError('CourseChanged', {
  message: (p: { courseId: string; version: string }) =>
    `Course ${p.courseId} changed since version ${p.version}`,
}) {}

/** The idempotency key was used before, for a different request. */
export class IdempotencyKeyReused extends TaggedError('IdempotencyKeyReused', {
  message: (p: { key: string }) => `Idempotency key ${p.key} was used for a different request`,
}) {}

/** Another request with the same idempotency key is saving right now. */
export class IdempotencyKeyInUse extends TaggedError('IdempotencyKeyInUse', {
  message: (p: { key: string }) => `Idempotency key ${p.key} is being saved right now`,
}) {}

/** A page cursor this API did not issue, or one that was altered. */
export class InvalidCursor extends TaggedError('InvalidCursor', {
  message: (p: { cursor: string }) => `Cursor ${p.cursor} is not one this API issued`,
}) {}

/** The database failed: unreachable, timed out, or holding a document the schema cannot read. */
export class DbError extends TaggedError('DbError', {
  message: (p: { operation: string }) => `Database ${p.operation} failed`,
}) {}

/**
 * Every way saveCourse can fail. DbError = the store failed; UnexpectedError = anything else
 * threw inside the workflow (a bug). Both answer 500.
 */
export type SaveCourseError =
  | CourseRejected
  | CourseNotFound
  | InstitutionNotFound
  | InstitutionMismatch
  | CourseForbidden
  | CourseChanged
  | IdempotencyKeyReused
  | IdempotencyKeyInUse
  | DbError
  | UnexpectedError;

/** Every way getCourse can fail: a subset of SaveCourseError, so one HTTP mapping serves both. */
export type GetCourseError = CourseNotFound | DbError;
