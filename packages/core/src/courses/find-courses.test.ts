import { ok } from 'awaitly';
import { describe, expect, it, vi } from 'vitest';
import { buildInstitution, buildCourse, uuid, seededFaker } from '../seed/builders.ts';
import type { CatalogueUser } from './access.ts';
import { FIND_COURSES_LIMIT, findCourses, identifierValues } from './find-courses.ts';
import type { ListCourses } from './find-courses.ts';

function arrange(catalogue: 'View' | undefined, stored = 1) {
  const f = seededFaker(41);
  const institution = buildInstitution(f);
  const courses = Array.from({ length: stored }, () => buildCourse(f, institution));

  const user: CatalogueUser = {
    id: uuid(f),
    institutionId: institution.id,
    rights: catalogue === undefined ? {} : { [institution.id]: { catalogue } },
  };

  const listCourses = vi.fn<ListCourses>((args) =>
    Promise.resolve(ok(courses.slice(0, args.limit))),
  );

  return { institution, courses, user, listCourses };
}

describe('findCourses', () => {
  it('asks the store for the identifier as sent and without separators, and returns one page', async () => {
    // Arrange
    const { institution, courses, user, listCourses } = arrange('View');

    // Act
    const result = await findCourses(
      { institutionId: institution.id, identifier: 'cs-101', user },
      { listCourses },
    );

    // Assert
    expect(result).toEqual(ok({ courses, next: undefined }));
    expect(listCourses).toHaveBeenCalledWith({
      institutionId: institution.id,
      identifiers: ['cs-101', 'CS101'],
      valid: undefined,
      after: undefined,
      limit: FIND_COURSES_LIMIT.default + 1,
    });
  });

  it('returns a cursor when there is another page, and resumes after the last course with it', async () => {
    // Arrange
    const { institution, courses, user, listCourses } = arrange('View', 3);

    // Act
    const first = await findCourses(
      { institutionId: institution.id, limit: 2, user },
      { listCourses },
    );

    const next = first.ok ? first.value.next : undefined;
    await findCourses(
      { institutionId: institution.id, limit: 2, cursor: next, user },
      { listCourses },
    );

    // Assert
    expect(first.ok && first.value.courses).toEqual(courses.slice(0, 2));
    expect(next).toEqual(expect.any(String));
    expect(listCourses).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: { at: expect.any(Number), id: courses[1]?.id } }),
    );
  });

  it('refuses a cursor it did not issue, without asking the store', async () => {
    // Arrange
    const { institution, user, listCourses } = arrange('View');

    // Act
    const result = await findCourses(
      { institutionId: institution.id, cursor: 'not-a-cursor', user },
      { listCourses },
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('InvalidCursor');
    expect(listCourses).not.toHaveBeenCalled();
  });

  it('refuses a caller with no rights on the institution, without asking the store', async () => {
    // Arrange
    const { institution, user, listCourses } = arrange(undefined);

    // Act
    const result = await findCourses(
      { institutionId: institution.id, identifier: 'CS101', user },
      { listCourses },
    );

    // Assert
    expect(!result.ok && result.error.type).toBe('CourseForbidden');
    expect(listCourses).not.toHaveBeenCalled();
  });
});

describe('identifierValues', () => {
  it('sends an identifier with no separators once', () => {
    expect(identifierValues('CS101')).toEqual(['CS101']);
  });
});
