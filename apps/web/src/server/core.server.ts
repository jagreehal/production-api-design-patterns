/**
 * The core, opened once per server process, exactly as the API and the CLI open it. Server only:
 * it holds the database pool.
 */
import { loadConfig, Uuid, openCore, courseVersion } from '@catalogue/core';
import type { CatalogueUser, Core, Course } from '@catalogue/core';
import { getCookie } from '@tanstack/react-start/server';

let opened: Promise<Core> | undefined;

export const core = (): Promise<Core> => (opened ??= loadConfig(process.env).then(openCore));

export const TOKEN_COOKIE = 'catalogue_token';

/** The page's id, as the core's id type. The validator already checked its shape. */
export const courseIdOf = (id: string): Uuid => Uuid.parse(id);

/** The caller, from the token cookie, verified by the core. Undefined when signed out. */
export async function signedIn(): Promise<{ core: Core; user: CatalogueUser | undefined }> {
  const opened = await core();

  return { core: opened, user: await opened.signIn(getCookie(TOKEN_COOKIE)) };
}

/** What the page shows: the core's course, narrowed to plain fields the browser can hold. */
export type CourseView = {
  id: string;
  institutionId: string;
  title: string;
  department: string;
  code: string;
  valid: boolean;
  warnings: Array<string>;
  version: string;
};

export const toView = (course: Course): CourseView => ({
  id: course.id,
  institutionId: course.institutionId,
  title: course.title ?? '',
  department: course.department ?? '',
  code: course.code ?? '',
  valid: course.valid,
  warnings: course.validationErrors,
  version: courseVersion(course),
});
