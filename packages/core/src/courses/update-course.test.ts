import { ok } from 'awaitly';
import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { buildInstitution, buildCourse, uuid, seededFaker } from '../seed/builders.ts';
import type { CatalogueUser } from './access.ts';
import type { CourseStore, CourseWrite } from './save-course.ts';
import { updateCourse } from './update-course.ts';

function arrange() {
  const f = seededFaker(31);
  const institution = buildInstitution(f);
  const existing = buildCourse(f, institution);

  const user: CatalogueUser = {
    id: uuid(f),
    institutionId: institution.id,
    rights: { [institution.id]: { catalogue: 'Edit' } },
  };

  const store = mock<CourseStore>();
  store.findCourse.mockResolvedValue(ok(existing));
  store.findInstitution.mockResolvedValue(ok(institution));
  store.findClashes.mockResolvedValue(ok({ previousCodes: [] }));
  store.writeCourse.mockResolvedValue(ok('written'));

  return { existing, user, store };
}

describe('updateCourse (PATCH)', () => {
  it('keeps every field it is not sent, and reads undefined as not sent', async () => {
    // Arrange
    const { existing, user, store } = arrange();

    // Act
    const result = await updateCourse(
      { courseId: existing.id, changes: { title: 'Patched', department: undefined }, user },
      store,
    );

    // Assert
    expect(result.ok).toBe(true);
    const write: CourseWrite | undefined = store.writeCourse.mock.calls[0]?.[0];
    expect(write?.course).toMatchObject({
      title: 'Patched',
      department: existing.department,
      previousCodes: existing.previousCodes,
      assessments: existing.assessments,
    });
  });

  it('answers CourseNotFound for a missing course, and writes nothing', async () => {
    // Arrange
    const { existing, user, store } = arrange();
    store.findCourse.mockResolvedValue(ok(undefined));

    // Act
    const result = await updateCourse(
      { courseId: existing.id, changes: { title: 'x' }, user },
      store,
    );

    // Assert
    expect(result.ok ? undefined : result.error.type).toBe('CourseNotFound');
    expect(store.writeCourse).not.toHaveBeenCalled();
  });
});
