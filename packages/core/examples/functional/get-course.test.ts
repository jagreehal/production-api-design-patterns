import { ok } from 'awaitly';
import { describe, expect, it } from 'vitest';
import { buildInstitution, buildCourse, seededFaker } from '../../src/seed/builders.ts';
import type { CatalogueUser } from '../../src/courses/access.ts';
import { getCourse } from '../../src/courses/get-course.ts';

describe('functional: getCourse(args, deps)', () => {
  it('needs only the one store function it calls', async () => {
    // Arrange
    const f = seededFaker(7);
    const institution = buildInstitution(f);
    const course = buildCourse(f, institution);

    const user: CatalogueUser = {
      id: institution.id,
      institutionId: institution.id,
      rights: { [institution.id]: { catalogue: 'View' } },
    };

    // Act: the deps type is { findCourse }, so that is all the test supplies.
    const result = await getCourse(
      { courseId: course.id, user },
      { findCourse: () => Promise.resolve(ok(course)) },
    );

    // Assert
    expect(result).toEqual(ok(course));
  });
});
