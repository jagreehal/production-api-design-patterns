import { err, isUnexpectedError, ok } from 'awaitly';
import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { buildInstitution, buildCourse, uuid, seededFaker } from '../seed/builders.ts';
import { DbError } from './errors.ts';
import { saveCourse } from './save-course.ts';
import type { CourseStore, CourseWrite } from './save-course.ts';
import { CourseInput } from './schema.ts';
import type { CatalogueUser } from './access.ts';
import type { Uuid } from './schema.ts';

const now = new Date('2026-06-01T00:00:00Z');

/** A user with Edit rights on the institution, as a legacy token describes them. */
const editorOf = (institutionId: Uuid, id: Uuid, right = 'Edit'): CatalogueUser => ({
  id,
  institutionId,
  rights: { [institutionId]: { catalogue: right } },
});

function arrange(seed = 11) {
  const f = seededFaker(seed);
  const institution = buildInstitution(f);
  const existing = buildCourse(f, institution);
  const userId = uuid(f);
  const user = editorOf(institution.id, userId);
  const store = mock<CourseStore>();
  store.findInstitution.mockResolvedValue(ok(institution));
  store.findCourse.mockResolvedValue(ok(existing));
  store.findClashes.mockResolvedValue(ok({ previousCodes: [] }));
  store.findIdempotency.mockResolvedValue(ok(undefined));
  store.writeCourse.mockResolvedValue(ok('written'));

  return { f, institution, existing, userId, user, store };
}

describe('saveCourse', () => {
  it('replaces a course and writes the change, its history and a course.saved fact together', async () => {
    // Arrange
    const { existing, userId, user, store } = arrange();
    const input = CourseInput.parse({ ...existing, title: 'Renamed' });

    // Act
    const result = await saveCourse(
      { courseId: existing.id, input, user, mode: 'replace', now },
      store,
    );

    // Assert
    expect(result.ok).toBe(true);
    expect(store.writeCourse).toHaveBeenCalledOnce();
    const write: CourseWrite | undefined = store.writeCourse.mock.calls[0]?.[0];
    expect(write?.course).toMatchObject({
      id: existing.id,
      title: 'Renamed',
      lastModifiedBy: userId,
      valid: true,
    });
    expect(write?.history.ops).toContainEqual({
      op: 'replace',
      path: '/title',
      value: 'Renamed',
      originalValue: existing.title,
    });
    expect(write?.fact).toEqual({
      type: 'course.saved',
      version: 1,
      courseId: existing.id,
      institutionId: existing.institutionId,
      isNew: false,
    });
  });

  it('rejects a duplicate course code before writing anything, so no history patch is left behind', async () => {
    // Arrange
    const { existing, user, store } = arrange();
    store.findClashes.mockResolvedValue(
      ok({ codeAsCode: '00000000-0000-4000-8000-aaaaaaaaaaaa', previousCodes: [] }),
    );

    // Act
    const result = await saveCourse(
      { courseId: existing.id, input: CourseInput.parse(existing), user, mode: 'replace', now },
      store,
    );

    // Assert
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.type).toBe('CourseRejected');
    expect(
      !result.ok &&
        result.error.type === 'CourseRejected' &&
        result.error.violations.map((v) => v.code),
    ).toEqual(['DUPLICATE_CODE']);
    expect(store.writeCourse).not.toHaveBeenCalled();
  });

  it('refuses to replace a course that does not exist', async () => {
    // Arrange
    const { f, institution, user, store } = arrange();
    store.findCourse.mockResolvedValue(ok(undefined));
    const courseId = uuid(f);

    // Act
    const result = await saveCourse(
      {
        courseId,
        input: CourseInput.parse({ institutionId: institution.id, title: 'x', code: 'X' }),
        user,
        mode: 'replace',
        now,
      },
      store,
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('CourseNotFound');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });

  it("gives a new course sent without credits the institution's default credits", async () => {
    // Arrange
    const { f, institution, userId, user, store } = arrange();
    store.findCourse.mockResolvedValue(ok(undefined));

    const input = CourseInput.parse({
      institutionId: institution.id,
      title: 'New',
      code: 'NEW001',
    });

    // Act
    const result = await saveCourse({ courseId: uuid(f), input, user, mode: 'create', now }, store);

    // Assert
    expect(result.ok && result.value).toMatchObject({
      isNew: true,
      course: { credits: institution.defaultCredits, createdBy: userId },
    });
  });

  it("returns the store's DbError, and writes nothing", async () => {
    // Arrange
    const { existing, user, store } = arrange();
    store.findInstitution.mockResolvedValue(err(new DbError({ operation: 'findInstitution' })));

    // Act
    const result = await saveCourse(
      { courseId: existing.id, input: CourseInput.parse(existing), user, mode: 'replace', now },
      store,
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('DbError');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });

  it('turns a throw inside the workflow into UnexpectedError instead of throwing', async () => {
    // Arrange
    const { existing, user, store } = arrange();
    store.writeCourse.mockRejectedValue(new Error('a bug'));

    // Act
    const result = await saveCourse(
      { courseId: existing.id, input: CourseInput.parse(existing), user, mode: 'replace', now },
      store,
    );

    // Assert
    expect(!result.ok && isUnexpectedError(result.error)).toBe(true);
  });

  it('answers NotFound for a course in an institution the user cannot see, so ids cannot be probed', async () => {
    // Arrange
    const { f, existing, store } = arrange();
    const outsider = editorOf(uuid(f), uuid(f));

    // Act
    const result = await saveCourse(
      {
        courseId: existing.id,
        input: CourseInput.parse(existing),
        user: outsider,
        mode: 'replace',
        now,
      },
      store,
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('CourseNotFound');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });

  it('forbids a View user from changing a course they can read', async () => {
    // Arrange
    const { f, institution, existing, store } = arrange();
    const viewer = editorOf(institution.id, uuid(f), 'View');

    // Act
    const result = await saveCourse(
      {
        courseId: existing.id,
        input: CourseInput.parse(existing),
        user: viewer,
        mode: 'replace',
        now,
      },
      store,
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('CourseForbidden');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });

  it('refuses a replace whose If-Match version is stale', async () => {
    // Arrange
    const { existing, user, store } = arrange();
    store.findCourse.mockResolvedValue(
      ok({ ...existing, updatedAt: new Date('2026-05-01T00:00:00Z') }),
    );

    // Act
    const result = await saveCourse(
      {
        courseId: existing.id,
        input: CourseInput.parse(existing),
        user,
        mode: 'replace',
        ifVersion: '1',
        now,
      },
      store,
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('CourseChanged');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });

  it('writes only if the course still has the version it read, and reports a lost race', async () => {
    // Arrange
    const { existing, user, store } = arrange();
    const readAt = new Date('2026-05-01T00:00:00Z');
    store.findCourse.mockResolvedValue(ok({ ...existing, updatedAt: readAt }));
    store.writeCourse.mockResolvedValue(ok('stale'));

    // Act
    const result = await saveCourse(
      { courseId: existing.id, input: CourseInput.parse(existing), user, mode: 'replace', now },
      store,
    );

    // Assert
    expect(store.writeCourse.mock.calls[0]?.[0].expectedVersion).toBe(String(readAt.getTime()));
    expect(!result.ok && result.error.type).toBe('CourseChanged');
  });

  it('returns the first course when a create is retried with the same idempotency key', async () => {
    // Arrange
    const { f, institution, existing, user, store } = arrange();

    const input = CourseInput.parse({
      institutionId: institution.id,
      title: 'New',
      code: 'NEW002',
    });

    const args = {
      courseId: uuid(f),
      input,
      user,
      mode: 'create' as const,
      idempotencyKey: 'k1',
      now,
    };

    store.findCourse.mockResolvedValue(ok(undefined));

    await saveCourse(args, store);

    const first = store.writeCourse.mock.calls[0]?.[0].idempotency;
    store.findIdempotency.mockResolvedValue(
      ok({
        fingerprint: first?.fingerprint ?? '',
        courseId: existing.id,
      }),
    );
    store.findCourse.mockResolvedValue(ok(existing));

    // Act
    const retry = await saveCourse({ ...args, courseId: uuid(f) }, store);

    // Assert
    expect(first?.key).toBe(`${user.id}:k1`);
    expect(retry.ok && retry.value).toMatchObject({ replayed: true, course: { id: existing.id } });
    expect(store.writeCourse).toHaveBeenCalledOnce();
  });

  it('refuses an idempotency key reused for a different body', async () => {
    // Arrange
    const { f, institution, user, store } = arrange();
    store.findIdempotency.mockResolvedValue(
      ok({
        fingerprint: 'another request',
        courseId: uuid(f),
      }),
    );

    // Act
    const result = await saveCourse(
      {
        courseId: uuid(f),
        input: CourseInput.parse({ institutionId: institution.id, title: 'x' }),
        user,
        mode: 'create',
        idempotencyKey: 'k1',
        now,
      },
      store,
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('IdempotencyKeyReused');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });
});
