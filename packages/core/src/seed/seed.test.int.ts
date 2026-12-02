import { asc } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { courses } from '../db/schema.ts';
import { withTestDb } from '../testing.ts';
import { seedScenario } from './seed.ts';

const db = withTestDb();

const storedCourses = async () => db().select().from(courses).orderBy(asc(courses.id));

describe('seedScenario', () => {
  it('rebuilds exactly the same rows from the same seed, ids included', async () => {
    // Arrange / Act
    await seedScenario(db(), 'university-catalogue', { seed: 42 });
    const first = await storedCourses();
    await seedScenario(db(), 'university-catalogue', { seed: 42 });
    const second = await storedCourses();

    // Assert
    expect(first).toHaveLength(3);
    expect(second).toEqual(first);
  });

  it('builds different rows from a different seed, so the seed is doing the work', async () => {
    // Arrange / Act
    const a = await seedScenario(db(), 'university-catalogue', { seed: 42 });
    const b = await seedScenario(db(), 'university-catalogue', { seed: 43 });

    // Assert
    expect(b.courses.map((t) => t.id)).not.toEqual(a.courses.map((t) => t.id));
  });

  it('leaves only the seeded state behind when it resets', async () => {
    // Arrange
    await seedScenario(db(), 'university-catalogue', { seed: 1 });

    // Act
    const graph = await seedScenario(db(), 'training-provider', { seed: 1 });

    // Assert
    const ids = (await storedCourses()).map((t) => t.id);
    expect(ids).toEqual(graph.courses.map((t) => t.id).toSorted());
  });

  it('refuses a state the rules refuse, and writes nothing', async () => {
    // Arrange
    await seedScenario(db(), 'university-catalogue', { seed: 1 });
    const before = await storedCourses();

    // Act / Assert
    await expect(seedScenario(db(), 'previous-code-clash-incident')).rejects.toThrow(
      /previous code/,
    );
    expect(await storedCourses()).toEqual(before);
  });

  it('seeds that state on purpose, to reproduce an incident', async () => {
    // Act
    const graph = await seedScenario(db(), 'previous-code-clash-incident', { allowInvalid: true });

    // Assert
    const [owner, renumbered] = graph.courses;
    expect(renumbered?.previousCodes).toEqual([owner?.code]);
    expect(await storedCourses()).toHaveLength(2);
  });
});
