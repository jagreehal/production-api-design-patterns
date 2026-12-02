import { ok } from 'awaitly';
import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { buildInstitution, buildCourse, seededFaker } from '../../src/seed/builders.ts';
import type { CatalogueUser } from '../../src/courses/access.ts';
import type { CourseStore } from '../../src/courses/save-course.ts';
import { CourseService } from './course-service.ts';

function arrange() {
  const f = seededFaker(7);
  const institution = buildInstitution(f);
  const course = buildCourse(f, institution);

  const user: CatalogueUser = {
    id: institution.id,
    institutionId: institution.id,
    rights: { [institution.id]: { catalogue: 'View' } },
  };

  // The constructor wants the whole CourseStore, so the test needs all five functions. A mock
  // library fills in the four get never calls; without one you write them by hand.
  const store = mock<CourseStore>();
  store.findCourse.mockResolvedValue(ok(course));

  return { course, user, service: new CourseService(store) };
}

describe('classes: new CourseService(store).get(args)', () => {
  it('needs the whole store, though get calls one function', async () => {
    // Arrange
    const { course, user, service } = arrange();

    // Act
    const result = await service.get({ courseId: course.id, user });

    // Assert
    expect(result).toEqual(ok(course));
  });

  it('loses `this` when the method is passed on its own, as a route deps field would take it', async () => {
    // Arrange
    const { course, user, service } = arrange();
    const { get } = service;

    // Act + Assert: bind it, `(a) => service.get(a)`, or make it an arrow property.
    await expect(get({ courseId: course.id, user })).rejects.toThrow(TypeError);
  });
});
