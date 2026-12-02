import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { expectHardened, serve } from '../../test/http.ts';
import { createApp } from './app.ts';
import { openApiDocument } from './openapi.ts';
import { logger } from '../logger.ts';
import { Uuid, CourseNotFound } from '@catalogue/core';

const ID = Uuid.parse('00000000-0000-4000-8000-aaaaaaaaaaaa');

/** For a function the app needs wired but these tests never reach. */
const notReached = () => Promise.reject(new Error('not reached'));

/** No database: every request here is turned away before a dependency would matter. */
const baseUrl = serve(() =>
  createApp({
    saveCourse: notReached,
    updateCourse: notReached,
    findCourses: notReached,
    getCourse: () =>
      Promise.resolve({ ok: false as const, error: new CourseNotFound({ courseId: ID }) }),
    authenticate: (request) =>
      Promise.resolve(
        request.header('authorization') === 'Bearer test'
          ? { id: ID, institutionId: ID, rights: { [ID]: { catalogue: 'Edit' } } }
          : undefined,
      ),
    newId: () => ID,
    traceparent: () => undefined,
    isReady: () => Promise.resolve(true),
  }),
);

/** Every operation the API documents, so a new endpoint is checked without anyone adding it here. */
const operations = Object.entries(
  z.record(z.string(), z.record(z.string(), z.unknown())).parse(openApiDocument()['paths']),
).flatMap(([path, methods]) =>
  Object.keys(methods).map((method) => ({ method, path: path.replaceAll(/\{\w+\}/g, ID) })),
);

/** RFC 9457 Problem Details, with this API's code and requestId. */
const ErrorBody = z.object({
  type: z.url(),
  title: z.string(),
  status: z.number(),
  detail: z.string(),
  code: z.string(),
  requestId: z.string(),
});

describe('every documented operation', () => {
  it('is checked (the sweep found the routing)', () => {
    expect(operations.length).toBeGreaterThanOrEqual(4);
  });

  it.each(operations)('$method $path is hardened, and fails as JSON', async ({ method, path }) => {
    const response = await fetch(`${baseUrl()}${path}`, {
      method: method.toUpperCase(),
      headers: { 'content-type': 'application/json' },
      ...(method !== 'get' && { body: '{"broken":' }),
    });

    expectHardened(response);
    expect(response.ok || ErrorBody.safeParse(await response.json()).success).toBe(true);
  });
});

describe('the app', () => {
  it('answers an unknown route with the shared error body', async () => {
    const response = await fetch(`${baseUrl()}/nope`);

    expect(response.status).toBe(404);
    expectHardened(response);
    ErrorBody.parse(await response.json());
  });

  it('answers a body over 1mb with 413', async () => {
    const response = await fetch(`${baseUrl()}/v1/courses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
      body: JSON.stringify({ title: 'x'.repeat(1_100_000) }),
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('answers a body that is not JSON with 400 BAD_REQUEST, the code the contract lists', async () => {
    const response = await fetch(`${baseUrl()}/v1/courses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
      body: '{"title":',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      type: 'https://jagreehal.github.io/production-api-design-patterns/problems/bad-request',
      title: 'Bad Request',
      status: 400,
      code: 'BAD_REQUEST',
    });
  });

  it('rejects prerequisite fields the legacy app would read as operators', async () => {
    const response = await fetch(`${baseUrl()}/v1/courses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
      body: JSON.stringify({ institutionId: ID, prerequisites: [{ $where: 'sleep(1000)' }] }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('an error shaped like an HTTP error', () => {
  const lookalikeUrl = serve(() =>
    createApp({
      saveCourse: notReached,
      updateCourse: notReached,
      findCourses: notReached,
      // What a client library might throw: http-errors' shape, not its class.
      getCourse: () =>
        Promise.reject(
          Object.assign(new Error('upstream said no'), {
            status: 404,
            statusCode: 404,
            expose: true,
          }),
        ),
      authenticate: () =>
        Promise.resolve({ id: ID, institutionId: ID, rights: { [ID]: { catalogue: 'Edit' } } }),
      newId: () => ID,
      traceparent: () => undefined,
      isReady: () => Promise.resolve(true),
    }),
  );

  it('is a 500 with the generic message, not its own status', async () => {
    const response = await fetch(`${lookalikeUrl()}/v1/courses/${ID}`, {
      headers: { authorization: 'Bearer test' },
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: 'INTERNAL_ERROR',
      detail: 'Internal error, please try again or contact support',
    });
  });
});

describe('a refused request', () => {
  it('leaves one security.denied log line, which trace sampling cannot drop, and never the token', async () => {
    // Arrange
    const warn = vi.spyOn(logger, 'warn');

    // Act
    const response = await fetch(`${baseUrl()}/v1/courses/${ID}?probe=1`, {
      headers: { authorization: 'Bearer stolen-or-guessed' },
    });

    // Assert
    expect(response.status).toBe(401);
    expect(warn).toHaveBeenCalledWith(
      'security.denied',
      expect.objectContaining({
        code: 'UNAUTHORIZED',
        method: 'GET',
        path: `/v1/courses/${ID}`,
        tokenPresent: true,
      }),
    );
    expect(JSON.stringify(warn.mock.calls), 'the token must never reach a log').not.toContain(
      'stolen-or-guessed',
    );
    warn.mockRestore();
  });
});

describe('authentication that throws', () => {
  const getCourse = vi.fn(notReached);

  const failingUrl = serve(() =>
    createApp({
      saveCourse: notReached,
      updateCourse: notReached,
      findCourses: notReached,
      getCourse,
      // The user lookup behind the institutionid header failing, say: the database is down.
      authenticate: () => Promise.reject(new Error('database down')),
      newId: () => ID,
      traceparent: () => undefined,
      isReady: () => Promise.resolve(true),
    }),
  );

  it('fails closed: a generic 500, and the handler never runs', async () => {
    // Act
    const response = await fetch(`${failingUrl()}/v1/courses/${ID}`, {
      headers: { authorization: 'Bearer test' },
    });

    // Assert
    expect(response.status, 'an auth failure must never let the request through').toBe(500);
    expect(await response.json()).toMatchObject({
      code: 'INTERNAL_ERROR',
      detail: 'Internal error, please try again or contact support',
    });
    expect(getCourse).not.toHaveBeenCalled();
  });
});
