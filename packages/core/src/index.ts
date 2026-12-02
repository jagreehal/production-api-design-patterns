/**
 * `@catalogue/core`: the domains, their rules and their stores, one namespace per domain
 * (`core.courses` today; `core.releases` is a folder beside courses/ and one line in openCore). Every
 * app (the HTTP API, the CLI, the TanStack Start server functions) opens it the same way and only
 * maps its own input to these calls and the results back to its own output. No rule lives in an
 * app.
 *
 * Never initialises OpenTelemetry: the app does (`@catalogue/core/telemetry`), so these spans
 * join the app's trace.
 */
import { sql } from 'drizzle-orm';
import { catalogueTokenVerifier, withInstitution } from './auth.ts';
import type { CoreConfig } from './config.ts';
import { connect } from './db/connection.ts';
import type { Db } from './db/connection.ts';
import { createUserStore } from './db/users.ts';
import type { CatalogueUser } from './courses/access.ts';
import { createCourses } from './courses/index.ts';
import type { Courses } from './courses/index.ts';
import { createCourseStore } from './courses/store.ts';

export type Core = {
  /** One key per domain. */
  courses: Courses;
  /** The user a token names (legacy's institutionid override applied), or undefined if untrusted. */
  signIn: (token: string | undefined, institutionId?: string) => Promise<CatalogueUser | undefined>;
  /** The Drizzle database every store was given: for an app's health check, or a relay. */
  db: Db;
  /** True when the database answers a query: the readiness probe. */
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
};

/** Connect to the database and bind every operation to it. */
export async function openCore(
  config: Pick<CoreConfig, 'databaseUrl' | 'tokenKeys'>,
): Promise<Core> {
  const { db, close } = await connect(config.databaseUrl);
  const verify = catalogueTokenVerifier(config.tokenKeys);
  const users = createUserStore({ db });

  return {
    courses: createCourses(createCourseStore({ db })),
    signIn: async (token, institutionId) =>
      withInstitution(await verify(token), institutionId, users),
    db,
    ping: () =>
      db.execute(sql`select 1`).then(
        () => true,
        () => false,
      ),
    close,
  };
}

export * from './auth.ts';
export * from './config.ts';
export { connect, migrateDatabase } from './db/connection.ts';
export type { Database, Db } from './db/connection.ts';
export * as tables from './db/schema.ts';
export { LegacyFields } from './db/schema.ts';
export { createUserStore } from './db/users.ts';
export type { UserInstitutions, UserStore } from './db/users.ts';
export * from './outbox/relay.ts';
export { createOutboxStore, MAX_ATTEMPTS } from './outbox/store.ts';
export { catalogueAccess, InstitutionRights, CatalogueUser } from './courses/access.ts';
export type { Access } from './courses/access.ts';
export * from './courses/errors.ts';
export { createCourses } from './courses/index.ts';

export type {
  FindCourses,
  GetCourse,
  SaveCourse,
  Courses,
  CoursesDeps,
  UpdateCourse,
} from './courses/index.ts';

export { findCourses, identifierValues } from './courses/find-courses.ts';
export { FIND_COURSES_LIMIT } from './courses/find-courses.ts';
export type { CoursePage, FindCoursesArgs, FindCoursesError } from './courses/find-courses.ts';
export { savedOutcome, saveCourse, courseVersion, CourseSaved } from './courses/save-course.ts';

export type {
  SaveCourseArgs,
  SaveCourseResult,
  CourseStore,
  CourseWrite,
  WriteOutcome,
} from './courses/save-course.ts';

export { SOFT_RULES, warningsOf } from './courses/rules.ts';
export type { Warning, WarningCode } from './courses/rules.ts';
export * from './courses/schema.ts';
export { createCourseStore } from './courses/store.ts';
export { updateCourse } from './courses/update-course.ts';
export type { CourseChanges, UpdateCourseArgs } from './courses/update-course.ts';
