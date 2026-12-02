import { get as httpGet } from 'node:http';
import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTestDb } from '@catalogue/core/testing';
import {
  createOutboxStore,
  catalogueTokenVerifier,
  signCatalogueToken,
  withInstitution,
  createCourses,
  createCourseStore,
  createUserStore,
  emitterPublisher,
  relayOnce,
  tables,
} from '@catalogue/core';
import type { OutboxEvent, Course, LegacyFields } from '@catalogue/core';
import { uuid, seededFaker, seedScenario } from '@catalogue/core/seed';
import type { Graph, ScenarioName } from '@catalogue/core/seed';
import { createApp } from './app.ts';
import { fromHeaders } from './auth.ts';

const db = withTestDb();
const f = seededFaker(99);
const userId = uuid(f);
const newCourseId = uuid(f);
const traceparent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
const secret = 'integration-test-secret-at-least-32-characters'; // ner-scan-ignore: test fixture

let server: Server;
let baseUrl = '';

// Each save one millisecond later than the last, so versions differ and stat rates stay on 2026-06-01.
let tick = 0;

beforeAll(async () => {
  const courses = createCourses(createCourseStore({ db: db() }));

  const app = createApp({
    saveCourse: (args) =>
      courses.save({ ...args, now: new Date(Date.UTC(2026, 5, 1) + (tick += 1)) }),
    updateCourse: (args) =>
      courses.update({ ...args, now: new Date(Date.UTC(2026, 5, 1) + (tick += 1)) }),
    getCourse: courses.get,
    findCourses: courses.find,
    authenticate: fromHeaders(async (token, institutionId) =>
      withInstitution(
        await catalogueTokenVerifier({ secret })(token),
        institutionId,
        createUserStore({ db: db() }),
      ),
    ),
    newId: () => newCourseId,
    traceparent: () => traceparent,
    isReady: async () => true,
  });

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${z.object({ port: z.number() }).parse(server.address()).port}`;
});

afterAll(() => {
  server.close();
});

/** A token for a user logged into the institution, with this catalogue right. */
const tokenFor = (institutionId: string, right = 'Edit') =>
  signCatalogueToken(
    { id: userId, institutionId, rights: { [institutionId]: { catalogue: right } } },
    { secret },
  );

type CallOptions = { token?: string; headers?: Record<string, string> };

/** What a client sends: course-shaped, but ids are plain strings until the API parses them. */
type WireBody = Omit<Partial<Course>, 'institutionId'> & { institutionId?: string };

/**
 * Bodies are course-shaped, valid or deliberately not. Without a token, the caller is an Edit
 * user of the body's institution (or of a random institution when there is no body).
 */
const call = async (
  method: string,
  path: string,
  ...[body, options = {}]: [body?: WireBody, options?: CallOptions]
) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${options.token ?? (await tokenFor(body?.institutionId ?? uuid(f)))}`,
      ...options.headers,
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });

/** The course's current ETag, read the way a client would. */
const etagOf = async (course: Pick<Course, 'id' | 'institutionId'>) => {
  const response = await call('GET', `/v1/courses/${course.id}`, undefined, {
    token: await tokenFor(course.institutionId),
  });

  const etag = response.headers.get('etag');

  if (etag === null) {
    throw new Error(`GET ${course.id} answered ${response.status} with no ETag`);
  }

  return etag;
};

/** Read, then replace with If-Match: the request a well-behaved client sends. */
const replace = async (course: Course, body: WireBody, options: CallOptions = {}) =>
  call('PUT', `/v1/courses/${course.id}`, body, {
    ...options,
    headers: { 'if-match': await etagOf(course), ...options.headers },
  });

/** Read, then change some fields with If-Match, as an Edit user of the course's institution. */
const patch = async (course: Course, body: WireBody, options: CallOptions = {}) =>
  call('PATCH', `/v1/courses/${course.id}`, body, {
    token: await tokenFor(course.institutionId),
    ...options,
    headers: { 'if-match': await etagOf(course), ...options.headers },
  });

const { courseAssessments, courseHistory, courses, outbox, users } = tables;

/** The stored course, read the way the core reads it (inside tests, after withTestDb's beforeAll). */
const stored = async (courseId: Course['id']) => {
  const found = await createCourseStore({ db: db() }).findCourse({ courseId });

  if (!found.ok) {
    throw found.error;
  }

  return found.value;
};

const historyOf = (courseId: string) =>
  db().select().from(courseHistory).where(eq(courseHistory.courseId, courseId));

/** Sets fields /v1 does not model, as the legacy app writes them. */
const setLegacyFields = (courseId: string, extra: LegacyFields) =>
  db().update(courses).set({ extra }).where(eq(courses.id, courseId));

const first = <T>(items: ReadonlyArray<T>): T => {
  const item = items[0];

  if (item === undefined) {
    throw new Error('scenario seeded nothing');
  }

  return item;
};

let graph: Graph;

const seed = async (name: ScenarioName) => {
  graph = await seedScenario(db(), name, { seed: 5 });
};

describe('PUT /v1/courses/:id', () => {
  beforeEach(() => seed('university-catalogue'));

  it('replaces the course, records history and an outbox fact in the same write', async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await replace(course, { ...course, title: 'Renamed in v2' });

    // Assert
    expect(response.status).toBe(200);
    const saved = await stored(course.id);
    expect(saved).toMatchObject({ title: 'Renamed in v2', code: course.code, valid: true });
    // Rows sent back with their ids keep them, so history never records an id changing.
    expect(saved?.assessments.map((a) => a.id)).toEqual(course.assessments.map((a) => a.id));
    const patches = await historyOf(course.id);
    expect(patches).toHaveLength(1);
    expect(first(patches).ops).toContainEqual({
      op: 'replace',
      path: '/title',
      value: 'Renamed in v2',
      originalValue: course.title,
    });
    const facts = await db().select().from(outbox);
    expect(facts).toMatchObject([
      {
        type: 'course.saved',
        payload: { courseId: course.id, institutionId: course.institutionId, isNew: false },
        traceparent,
        publishedAt: null,
      },
    ]);
  });

  it('rejects a duplicate course code with 422 and leaves no history patch or fact (legacy bug 1)', async () => {
    // Arrange
    const [target, other] = [graph.courses[0], graph.courses[1]];

    if (!target || !other) {
      throw new Error('university-catalogue seeds three courses');
    }

    // Act
    const response = await replace(target, { ...target, code: other.code });

    // Assert
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: 'COURSE_REJECTED',
      details: { violations: [{ code: 'DUPLICATE_CODE', courseId: other.id }] },
    });
    expect(await stored(target.id)).toMatchObject({ code: target.code });
    expect(await db().$count(courseHistory)).toBe(0);
    expect(await db().$count(outbox)).toBe(0);
  });

  it('answers 404 for a course that does not exist', async () => {
    const response = await call('PUT', `/v1/courses/${uuid(f)}`, first(graph.courses), {
      headers: { 'if-match': '"0"' },
    });

    expect(response.status).toBe(404);
  });

  it('answers 400 with the failing fields for a body that is not a course', async () => {
    // Act
    const response = await replace(first(graph.courses), { institutionId: 'nope', credits: -1 });

    // Assert
    expect(response.status).toBe(400);

    const body = z
      .object({ details: z.object({ issues: z.array(z.object({ path: z.string() })) }) })
      .parse(await response.json());

    expect(body.details.issues.map((issue) => issue.path)).toEqual(['institutionId', 'credits']);
  });
});

describe('PUT /v1/courses/:id replaces the whole course', () => {
  beforeEach(() => seed('university-catalogue'));

  it('clears every input field the body leaves out, and keeps the fields /v1 does not expose', async () => {
    // Arrange: a legacy field /v1 never returns
    const course = first(graph.courses);
    await setLegacyFields(course.id, { enrolledCount: 42 });

    // Act
    const response = await replace(course, {
      institutionId: course.institutionId,
      title: 'Only a title',
    });

    // Assert
    expect(response.status).toBe(200);
    const saved = await stored(course.id);
    expect(saved).toMatchObject({
      title: 'Only a title',
      previousCodes: [],
      assessments: [],
      enrolledCount: 42,
    });
    expect(saved?.department).toBeUndefined();
  });
});

describe('PATCH /v1/courses/:id', () => {
  beforeEach(() => seed('university-catalogue'));

  it('changes only the fields it is sent and keeps the rest, lists included', async () => {
    // Arrange
    const course = first(graph.courses);
    await setLegacyFields(course.id, { enrolledCount: 42 });

    // Act
    const response = await patch(course, { title: 'Patched' });

    // Assert
    expect(response.status).toBe(200);
    const saved = await stored(course.id);
    expect(saved).toMatchObject({
      title: 'Patched',
      department: course.department,
      code: course.code,
      previousCodes: course.previousCodes,
      enrolledCount: 42,
      valid: true,
    });
    expect(saved?.assessments).toHaveLength(course.assessments.length);
    const [history] = await historyOf(course.id);
    // Every save also records who saved it; the seeded course had no createdBy yet.
    const bookkeeping = new Set(['/createdBy', '/lastModifiedBy']);
    expect(history?.ops.filter((op) => !bookkeeping.has(op.path))).toEqual([
      { op: 'replace', path: '/title', value: 'Patched', originalValue: course.title },
    ]);
  });

  it('answers 412 to a weak ETag in If-Match, which never matches (RFC 9110)', async () => {
    // Arrange
    const course = first(graph.courses);
    const etag = await etagOf(course);

    // Act
    const response = await call(
      'PATCH',
      `/v1/courses/${course.id}`,
      { title: 'Weak' },
      {
        token: await tokenFor(course.institutionId),
        headers: { 'if-match': `W/${etag}` },
      },
    );

    // Assert
    expect(response.status).toBe(412);
    expect(await stored(course.id)).toMatchObject({ title: course.title });
  });

  it('reads a body sent as application/merge-patch+json, the media type PATCH semantics follow', async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await patch(
      course,
      { title: 'Merge patched' },
      { headers: { 'content-type': 'application/merge-patch+json' } },
    );

    // Assert
    expect(response.status).toBe(200);
    expect(await stored(course.id)).toMatchObject({
      title: 'Merge patched',
    });
  });

  it('keeps a negative weight legacy stored: GET reads it, PATCH saves around it, PUT refuses it', async () => {
    // Arrange: written past the core, as the legacy API may have left it.
    const course = first(graph.courses);
    // Totals 100, so the hard rules pass; only the input bounds refuse it.

    const assessments = [
      { name: 'Exam', weight: 110 },
      { name: 'Penalty', weight: -10 },
    ];

    await db().delete(courseAssessments).where(eq(courseAssessments.courseId, course.id));
    await db()
      .insert(courseAssessments)
      .values(
        assessments.map((a, position) => ({ ...a, id: uuid(f), courseId: course.id, position })),
      );
    const token = await tokenFor(course.institutionId);

    // Act
    const read = await call('GET', `/v1/courses/${course.id}`, undefined, { token });
    const patched = await patch(course, { title: 'Patched' });

    const replaced = await replace(
      course,
      { institutionId: course.institutionId, assessments },
      { token },
    );

    // Assert
    expect(read.status).toBe(200);
    expect(patched.status).toBe(200);
    expect(await stored(course.id)).toMatchObject({
      title: 'Patched',
      assessments,
    });
    expect(replaced.status, 'a client must not write a new negative weight').toBe(400);
  });

  it('refuses a body that is not JSON with 415, and writes nothing', async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await patch(
      course,
      { title: 'Ignored' },
      { headers: { 'content-type': 'text/plain' } },
    );

    // Assert
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
    expect(await db().$count(courseHistory, eq(courseHistory.courseId, course.id))).toBe(0);
  });

  it('clears a nullable field sent as null, and reports the soft rule it now breaks', async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await patch(course, { code: null });

    // Assert
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      course: { code: null, valid: false },
      warnings: [{ code: 'CODE_REQUIRED', message: 'A course code is required' }],
    });
  });

  it('answers 428 PRECONDITION_REQUIRED without If-Match, and writes nothing', async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await call(
      'PATCH',
      `/v1/courses/${course.id}`,
      { title: 'x' },
      {
        token: await tokenFor(course.institutionId),
      },
    );

    // Assert
    expect(response.status).toBe(428);
    expect(await response.json()).toMatchObject({ code: 'PRECONDITION_REQUIRED', status: 428 });
    expect(await stored(course.id)).toMatchObject({ title: course.title });
  });

  it('answers 412 when the course changed since it was read, and writes nothing', async () => {
    // Arrange
    const course = first(graph.courses);
    const staleEtag = await etagOf(course);
    await patch(course, { title: 'First edit' });

    // Act
    const response = await call(
      'PATCH',
      `/v1/courses/${course.id}`,
      { title: 'Second edit' },
      {
        token: await tokenFor(course.institutionId),
        headers: { 'if-match': staleEtag },
      },
    );

    // Assert
    expect(response.status).toBe(412);
    expect(await stored(course.id)).toMatchObject({ title: 'First edit' });
  });

  it("answers 409 to a institutionId that is not the course's", async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await patch(
      course,
      { institutionId: uuid(f) },
      { token: await tokenFor(course.institutionId) },
    );

    // Assert
    expect(response.status).toBe(409);
  });

  it('answers 404 for a course that does not exist', async () => {
    // Act
    const response = await call(
      'PATCH',
      `/v1/courses/${uuid(f)}`,
      { title: 'x' },
      {
        token: await tokenFor(first(graph.courses).institutionId),
        headers: { 'if-match': '"0"' },
      },
    );

    // Assert
    expect(response.status).toBe(404);
  });
});

describe('POST /v1/courses', () => {
  it('creates a course with the institution defaults and derived fields', async () => {
    // Arrange
    await seed('university-catalogue');
    const institution = first(graph.institutions);

    // Act
    const response = await call('POST', '/v1/courses', {
      institutionId: institution.id,
      title: 'Brand new',
      code: 'cs-901',
      assessments: [
        { name: 'Exam', weight: 70 },
        { name: 'Lab reports', weight: 30 },
      ],
    });

    // Assert
    expect(response.status).toBe(201);
    expect(response.headers.get('location')).toBe(`/v1/courses/${newCourseId}`);
    // The ETag is updatedAt in milliseconds, so the two always agree.
    const version = Number(response.headers.get('etag')?.replaceAll('"', ''));
    expect(await response.json()).toMatchObject({
      course: {
        createdAt: new Date(version).toISOString(),
        updatedAt: new Date(version).toISOString(),
      },
    });
    expect(await stored(newCourseId)).toMatchObject({
      // Stored upper case without separators, so cs-901 and CS901 are one code.
      code: 'CS901',
      credits: institution.defaultCredits,
      totalWeight: 100,
      valid: true,
    });
  });

  it('saves a course with soft-rule problems as invalid and returns them as warnings', async () => {
    // Arrange
    await seed('university-catalogue');

    // Act
    const response = await call('POST', '/v1/courses', {
      institutionId: first(graph.institutions).id,
      code: 'NT001',
    });

    // Assert
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      warnings: [
        { code: 'TITLE_REQUIRED', message: 'A title is required' },
        {
          code: 'ASSESSMENT_REQUIRED',
          message: 'At least one assessment is required',
        },
      ],
    });
    expect(await stored(newCourseId)).toMatchObject({ valid: false });
  });

  it('allows the same course code under a different institution', async () => {
    // Arrange: two institutions, each with a course holding the same course code.
    await seed('two-institutions-same-code');
    const course = first(graph.courses);

    // Act
    const response = await replace(course, { ...course, title: 'Still fine' });

    // Assert: the other institution's course does not count as a duplicate.
    expect(response.status).toBe(200);
    expect(await stored(course.id)).toMatchObject({ title: 'Still fine' });
  });

  it('refuses an external code at an institution without the feature', async () => {
    // Arrange
    await seed('university-catalogue');

    // Act
    const response = await call('POST', '/v1/courses', {
      institutionId: first(graph.institutions).id,
      title: 'Alt',
      useExternalCode: true,
      externalCode: 'EXT-1',
    });

    // Assert
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      details: { violations: [{ code: 'EXTERNAL_CODE_NOT_ALLOWED' }] },
    });
  });

  it('answers 422 for an institution that does not exist', async () => {
    await seed('university-catalogue');

    const response = await call('POST', '/v1/courses', {
      institutionId: uuid(f),
      title: 'x',
      code: 'X',
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'INSTITUTION_NOT_FOUND' });
  });
});

/** Search an institution's catalogue, as an Edit user of that institution unless a token is given. */
const find = async (institutionId: string, identifier: string, token?: string) =>
  call(
    'GET',
    `/v1/courses?${new URLSearchParams({ institutionId, identifier }).toString()}`,
    undefined,
    {
      token: token ?? (await tokenFor(institutionId)),
    },
  );

const withCode = () => {
  const course = graph.courses.find((candidate) => (candidate.code ?? '').length > 4);

  if (course?.code === undefined || course.code === null) {
    throw new Error('university-catalogue seeds a course with a course code');
  }

  return { course, code: course.code };
};

/**
 * The status of a GET sent the way a server-side institution revalidates. Not fetch: the Fetch spec
 * adds `Cache-Control: no-cache` to any conditional request, which always forces a 200.
 */
const revalidate = async (course: Course, etag: string) => {
  const token = await tokenFor(course.institutionId);

  return new Promise<number | undefined>((resolve, reject) => {
    httpGet(
      `${baseUrl}/v1/courses/${course.id}`,
      { headers: { authorization: `Bearer ${token}`, 'if-none-match': etag } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    ).on('error', reject);
  });
};

describe('GET /v1/courses/:id revalidation (If-None-Match)', () => {
  beforeEach(() => seed('university-catalogue'));

  it("answers 304 while the institution's copy is current, and 200 once the course is saved", async () => {
    // Arrange
    const course = first(graph.courses);
    const etag = await etagOf(course);

    // Act
    const current = await revalidate(course, etag);
    await patch(course, { title: 'Saved since' });
    const stale = await revalidate(course, etag);

    // Assert
    expect(current).toBe(304);
    expect(stale).toBe(200);
  });
});

describe('GET /v1/courses (find and list)', () => {
  beforeEach(() => seed('university-catalogue'));

  it('finds a course by its course code written with separators, so a client gets its id', async () => {
    // Arrange
    const { course, code } = withCode();

    // Act
    const response = await find(course.institutionId, `${code.slice(0, 2)}-${code.slice(2)}`);

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toBeNull();

    const body = z
      .object({ courses: z.array(z.object({ id: z.string() })) })
      .parse(await response.json());

    expect(body.courses.map((found) => found.id)).toEqual([course.id]);
  });

  it('finds a course by a previous code', async () => {
    // Arrange
    const course = first(graph.courses);
    await db()
      .update(courses)
      .set({ previousCodes: ['OLD-CAT-7'] })
      .where(eq(courses.id, course.id));

    // Act
    const response = await find(course.institutionId, 'OLD-CAT-7');

    // Assert
    expect(await response.json()).toMatchObject({ courses: [{ id: course.id }] });
  });

  it('answers an empty list, not 404, when nothing matches', async () => {
    // Arrange
    const course = first(graph.courses);

    // Act
    const response = await find(course.institutionId, 'NOTHING-HAS-THIS');

    // Assert
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ courses: [], next: null });
  });

  it("refuses a caller with no rights on the institution with 403, not the institution's courses", async () => {
    // Arrange
    const { course, code } = withCode();

    // Act
    const response = await find(course.institutionId, code, await tokenFor(uuid(f)));

    // Assert
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it("lists the token's institution a page at a time, until next is null", async () => {
    // Arrange: university-catalogue seeds three courses.
    const institutionId = first(graph.institutions).id;
    const token = await tokenFor(institutionId);

    const Page = z.object({
      courses: z.array(z.object({ id: z.string() })),
      next: z.string().nullable(),
    });

    // Act: no institutionId (the token names it), two per page.
    const pages: Array<z.infer<typeof Page>> = [];
    let cursor: string | null = '';

    while (cursor !== null) {
      const query = new URLSearchParams({ limit: '2', ...(cursor !== '' && { cursor }) });
      const response = await call('GET', `/v1/courses?${query.toString()}`, undefined, { token });
      const page = Page.parse(await response.json());
      pages.push(page);
      cursor = page.next;
    }

    // Assert
    expect(pages.map((page) => page.courses.length)).toEqual([2, 1]);
    expect(pages.flatMap((page) => page.courses.map((c) => c.id)).toSorted()).toEqual(
      graph.courses.map((c) => c.id).toSorted(),
    );
  });

  it('lists only incomplete courses with valid=false, the drafts list', async () => {
    // Arrange
    const course = first(graph.courses);
    await db().update(courses).set({ valid: false }).where(eq(courses.id, course.id));

    // Act
    const response = await call('GET', '/v1/courses?valid=false', undefined, {
      token: await tokenFor(course.institutionId),
    });

    // Assert
    expect(await response.json()).toMatchObject({ courses: [{ id: course.id }], next: null });
  });

  it('answers 400 to a cursor it did not issue', async () => {
    const response = await call('GET', '/v1/courses?cursor=made-up', undefined, {
      token: await tokenFor(first(graph.institutions).id),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: 'cursor' }] },
    });
  });

  it('answers 400 when a token for several institutions names none', async () => {
    const response = await call('GET', '/v1/courses', undefined, {
      token: await multiInstitutionToken(),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      details: { issues: [{ path: 'institutionId' }] },
    });
  });
});

describe('an institution locked for non-payment', () => {
  beforeEach(() => seed('university-catalogue'));

  it('answers 402 to every courses route, as legacy does, and writes nothing', async () => {
    // Arrange
    const course = first(graph.courses);
    const etag = await etagOf(course);

    const token = await signCatalogueToken(
      {
        id: userId,
        institutionId: course.institutionId,
        rights: { [course.institutionId]: { catalogue: 'Edit' } },
        lockedForNonPayment: true,
      },
      { secret },
    );

    // Act
    const read = await call('GET', `/v1/courses/${course.id}`, undefined, { token });

    const write = await call(
      'PATCH',
      `/v1/courses/${course.id}`,
      { title: 'Unpaid edit' },
      {
        token,
        headers: { 'if-match': etag },
      },
    );

    // Assert
    expect(read.status, 'the legacy app refuses with 402').toBe(402);
    expect(await read.json()).toMatchObject({ code: 'PAYMENT_REQUIRED' });
    expect(write.status).toBe(402);
    expect(await stored(course.id)).toMatchObject({ title: course.title });
  });
});

describe('authentication', () => {
  it('answers 401 without a user and touches nothing', async () => {
    // Arrange
    await seed('university-catalogue');

    // Act
    const response = await fetch(`${baseUrl}/v1/courses/${first(graph.courses).id}`);

    // Assert
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('authorization (legacy UserAccess, catalogue)', () => {
  beforeEach(() => seed('university-catalogue'));

  it("answers 404, not 403, for another institution's course, so ids cannot be probed", async () => {
    // Arrange
    const course = first(graph.courses);
    const outsider = await tokenFor(uuid(f));

    // Act
    const read = await call('GET', `/v1/courses/${course.id}`, undefined, { token: outsider });

    const write = await call('PUT', `/v1/courses/${course.id}`, course, {
      token: outsider,
      headers: { 'if-match': '"0"' },
    });

    // Assert
    expect(read.status).toBe(404);
    expect(write.status).toBe(404);
  });

  it('lets a View user read a course and forbids them changing it', async () => {
    // Arrange
    const course = first(graph.courses);
    const viewer = await tokenFor(course.institutionId, 'View');

    // Act
    const read = await call('GET', `/v1/courses/${course.id}`, undefined, { token: viewer });
    const write = await replace(course, { ...course, title: 'Nope' }, { token: viewer });

    // Assert
    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
    expect(await stored(course.id)).toMatchObject({ title: course.title });
  });
});

describe('a row the store cannot read', () => {
  beforeEach(() => seed('university-catalogue'));

  it('answers 500 with the generic message, never the parse error', async () => {
    // Arrange: written past the core, as a broken legacy write or migration would leave it.
    const course = first(graph.courses);
    await setLegacyFields(course.id, { lastModifiedBy: 'not-an-id' });

    // Act
    const response = await call('GET', `/v1/courses/${course.id}`, undefined, {
      token: await tokenFor(course.institutionId),
    });

    // Assert
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: 'INTERNAL_ERROR',
      detail: 'Internal error, please try again or contact support',
    });
  });
});

describe('concurrent edits (ETag and If-Match)', () => {
  beforeEach(() => seed('university-catalogue'));

  it('requires If-Match on a replace: 428, not a validation 400', async () => {
    const course = first(graph.courses);

    const response = await call('PUT', `/v1/courses/${course.id}`, course, {
      token: await tokenFor(course.institutionId),
    });

    expect(response.status).toBe(428);
    expect(await response.json()).toMatchObject({ code: 'PRECONDITION_REQUIRED' });
  });

  it('answers 412 to the second of two edits made from the same read, and keeps the first', async () => {
    // Arrange: two people read the same version.
    const course = first(graph.courses);
    const etag = await etagOf(course);

    const edit = (title: string) =>
      call(
        'PUT',
        `/v1/courses/${course.id}`,
        { ...course, title },
        { headers: { 'if-match': etag } },
      );

    // Act
    const firstEdit = await edit('First');
    const secondEdit = await edit('Second');

    // Assert
    expect(firstEdit.status).toBe(200);
    expect(firstEdit.headers.get('etag')).not.toBe(etag);
    expect(secondEdit.status).toBe(412);
    expect(await secondEdit.json()).toMatchObject({ code: 'COURSE_CHANGED' });
    expect(await stored(course.id)).toMatchObject({ title: 'First' });
  });
});

describe('retried creates (Idempotency-Key)', () => {
  beforeEach(() => seed('university-catalogue'));

  it('creates one course for two requests with the same key and body', async () => {
    // Arrange
    const body = { institutionId: first(graph.institutions).id, title: 'Once', code: 'ONC001' };
    const headers = { 'idempotency-key': 'create-once-1' };

    // Act
    const original = await call('POST', '/v1/courses', body, { headers });
    const retry = await call('POST', '/v1/courses', body, { headers });

    // Assert
    expect(original.status).toBe(201);
    expect(retry.status).toBe(201);

    const ids = await Promise.all(
      [original, retry].map(
        async (r) =>
          z.object({ course: z.object({ id: z.string() }) }).parse(await r.json()).course.id,
      ),
    );

    expect(ids[0]).toBe(ids[1]);
    expect(await db().$count(courses, eq(courses.title, 'Once'))).toBe(1);
    expect(await db().$count(outbox)).toBe(1);
  });

  it('answers 422 to a key reused with a different body', async () => {
    const institutionId = first(graph.institutions).id;
    const headers = { 'idempotency-key': 'create-once-2' };

    await call('POST', '/v1/courses', { institutionId, title: 'A', code: 'AAA001' }, { headers });

    const reused = await call(
      'POST',
      '/v1/courses',
      { institutionId, title: 'B', code: 'BBB001' },
      { headers },
    );

    expect(reused.status).toBe(422);
    expect(await reused.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });
});

describe('outbox relay', () => {
  it('publishes the course.saved fact a save wrote, once, with its traceparent', async () => {
    // Arrange
    await seed('university-catalogue');
    const course = first(graph.courses);
    await replace(course, { ...course, title: 'Publish me' });
    const emitter = new EventEmitter();
    const heard: Array<OutboxEvent> = [];
    emitter.on('course.saved', (event: OutboxEvent) => heard.push(event));
    const deps = { store: createOutboxStore({ db: db() }), publisher: emitterPublisher(emitter) };

    // Act
    const firstRun = await relayOnce({}, deps);
    const secondRun = await relayOnce({}, deps);

    // Assert
    expect(firstRun).toEqual({ published: 1, failed: 0 });
    expect(secondRun).toEqual({ published: 0, failed: 0 });
    expect(heard).toMatchObject([
      { type: 'course.saved', payload: { courseId: course.id, isNew: false }, traceparent },
    ]);
    expect(await db().select().from(outbox)).toMatchObject([{ publishedAt: expect.any(Date) }]);
  });
});

/** A token with no institution, as legacy signs one for a key with more than one. */
const multiInstitutionToken = () => signCatalogueToken({ id: userId }, { secret });

describe('an API key covering several institutions (the institutionid header)', () => {
  beforeEach(async () => {
    await seed('university-catalogue');
    // Seeding resets the catalogue, not users.
    await db().delete(users);
  });

  it('reads a course of the institution it names, with the rights its user document holds', async () => {
    // Arrange: the user may use this institution, with View rights.
    const course = first(graph.courses);
    await db()
      .insert(users)
      .values({
        id: userId,
        institutionIds: [course.institutionId, uuid(f)],
        rights: { [course.institutionId]: { catalogue: 'View' } },
      });
    const token = await multiInstitutionToken();

    // Act
    const read = await call('GET', `/v1/courses/${course.id}`, undefined, {
      token,
      headers: { institutionid: course.institutionId },
    });

    const write = await call('PUT', `/v1/courses/${course.id}`, course, {
      token,
      headers: { institutionid: course.institutionId, 'if-match': read.headers.get('etag') ?? '' },
    });

    const withoutHeader = await call('GET', `/v1/courses/${course.id}`, undefined, { token });

    // Assert
    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
    expect(withoutHeader.status).toBe(404);
  });

  it("sees nothing through an institution that is not in the user's institutionIds", async () => {
    // Arrange
    const course = first(graph.courses);
    await db()
      .insert(users)
      .values({
        id: userId,
        institutionIds: [uuid(f)],
        rights: { [course.institutionId]: { catalogue: 'Edit' } },
      });

    // Act
    const response = await call('GET', `/v1/courses/${course.id}`, undefined, {
      token: await multiInstitutionToken(),
      headers: { institutionid: course.institutionId },
    });

    // Assert
    expect(response.status).toBe(404);
  });
});
