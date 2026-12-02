/**
 * Server functions: the web app's whole backend. Each one maps form input to a core call and the
 * Core's answer to what the page shows. They call the core in-process, not the API.
 */
import { createServerFn } from '@tanstack/react-start';
import { deleteCookie, setCookie } from '@tanstack/react-start/server';
import { z } from 'zod';
import type { Violation } from '@catalogue/core';
import { signedIn, toView, TOKEN_COOKIE, courseIdOf } from './core.server.ts';
import type { CourseView } from './core.server.ts';

export type { CourseView };

const CourseId = z.string().regex(/^[0-9a-f]{24}$/, 'a course id is 24 hex characters');

/** Why the page cannot show or save a course: the core's error type, and its message. */
export type Refused = {
  error: { type: string; message: string; violations?: Array<Violation> | undefined };
};

export const signIn = createServerFn({ method: 'POST' })
  .validator(z.object({ token: z.string().min(1) }))
  .handler(({ data }) => {
    // HttpOnly: page scripts never see the token. ponytail: no CSRF token; SameSite=Strict covers
    // the demo, add one before this serves real users.
    setCookie(TOKEN_COOKIE, data.token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env['NODE_ENV'] === 'production',
      path: '/',
    });
  });

export const signOut = createServerFn({ method: 'POST' }).handler(() => {
  deleteCookie(TOKEN_COOKIE, { path: '/' });
});

export const getCourse = createServerFn({ method: 'GET' })
  .validator(z.object({ id: CourseId }))
  .handler(async ({ data }): Promise<CourseView | Refused> => {
    const { core, user } = await signedIn();

    if (!user) {
      return { error: { type: 'Unauthenticated', message: 'Sign in with a token' } };
    }

    const result = await core.courses.get({ courseId: courseIdOf(data.id), user });

    // Missing and not-yours answer alike (CourseNotFound), as in the API, so ids cannot be probed.
    return result.ok
      ? toView(result.value)
      : { error: { type: result.error.type, message: result.error.message } };
  });

export const updateCourse = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: CourseId,
      version: z.string(),
      changes: z.object({ title: z.string(), department: z.string(), code: z.string() }),
    }),
  )
  .handler(async ({ data }): Promise<CourseView | Refused> => {
    const { core, user } = await signedIn();

    if (!user) {
      return { error: { type: 'Unauthenticated', message: 'Sign in with a token' } };
    }

    const { title, department, code } = data.changes;

    const result = await core.courses.update({
      courseId: courseIdOf(data.id),
      user,
      ifVersion: data.version,
      // An emptied course code clears it, as null does in the API's PATCH.
      changes: { title, department, code: code === '' ? null : code },
    });

    if (result.ok) {
      return toView(result.value.course);
    }

    const { type, message } = result.error;

    return {
      error: {
        type,
        message,
        ...(result.error.type === 'CourseRejected' && { violations: result.error.violations }),
      },
    };
  });
