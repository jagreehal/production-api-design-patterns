import { describe, expect, it } from 'vitest';
import { buildCourse, seededFaker, uuid } from '../seed/builders.ts';
import { seedScenario } from '../seed/seed.ts';
import { withTestDb } from '../testing.ts';
import { findClashes, writeCourse } from './store.ts';

const db = withTestDb();

describe('the Postgres course store', () => {
  it("answers 'conflict' when a unique index refuses a code the rules did not see taken", async () => {
    // Arrange: a save that passed its checks before another save took the code.
    const graph = await seedScenario(db(), 'university-catalogue', { seed: 7 });
    const [institution] = graph.institutions;
    const [taken] = graph.courses;
    const f = seededFaker(7);

    if (!institution || !taken) {
      throw new Error('the scenario seeds an institution and courses');
    }

    const course = buildCourse(f, institution, { code: taken.code });

    // Act
    const outcome = await writeCourse(
      {
        course,
        isNew: true,
        history: { ops: [], author: uuid(f) },
        fact: {
          type: 'course.saved',
          version: 1,
          courseId: course.id,
          institutionId: institution.id,
          isNew: true,
        },
        now: new Date(),
      },
      { db: db() },
    );

    // Assert
    expect(outcome).toEqual({ ok: true, value: 'conflict' });
  });

  it('reports prerequisites that name no stored course, so the rules refuse them before the foreign key does', async () => {
    // Arrange
    const graph = await seedScenario(db(), 'university-catalogue', { seed: 8 });
    const [course, other] = graph.courses;
    const missing = uuid(seededFaker(8));

    if (!course || !other) {
      throw new Error('the scenario seeds courses');
    }

    // Act
    const clashes = await findClashes(
      { course: { ...course, prerequisites: [{ courseId: other.id }, { courseId: missing }] } },
      { db: db() },
    );

    // Assert
    expect(clashes).toMatchObject({ ok: true, value: { missingPrerequisites: [missing] } });
  });
});
