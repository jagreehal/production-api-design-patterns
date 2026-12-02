import type { Db } from '../db/connection.ts';
import {
  courseAssessments,
  courseHistory,
  coursePrerequisites,
  courses,
  institutions,
  outbox,
} from '../db/schema.ts';
import { toRow, writeChildren } from '../courses/store.ts';
import { clashesFrom, hardViolations } from '../courses/rules.ts';
import { REFERENCE_DATE, seededFaker } from './builders.ts';
import type { Graph } from './builders.ts';
import { scenarios } from './scenarios.ts';
import type { ScenarioName } from './scenarios.ts';

export type SeedOptions = {
  /** Same seed, same rows. Default 1. */
  seed?: number;
  /** Empty every table this service owns first, so the database holds this state and nothing else. Default true. */
  reset?: boolean;
  /** Allow a graph the rules refuse. Needed for `invalid` scenarios. Default false. */
  allowInvalid?: boolean;
};

/** Cross-course rules a single builder cannot see: an identifier held twice inside one institution. */
export function graphViolations(graph: Graph): Array<string> {
  return graph.courses.flatMap((course) => {
    const institution = graph.institutions.find((c) => c.id === course.institutionId);

    if (!institution) {
      return [
        `course ${course.id} points at institution ${course.institutionId}, which the scenario does not seed`,
      ];
    }

    const others = graph.courses.filter(
      (t) => t.id !== course.id && t.institutionId === course.institutionId,
    );

    return hardViolations(course, institution, clashesFrom(course, others)).map(
      (v) => `course ${course.id}: ${v.message}`,
    );
  });
}

/**
 * Put the database into a named, known state and return what was written, so a test can
 * refer to the ids it seeded. Refuses a graph the rules would refuse, unless `allowInvalid`.
 */
export async function seedScenario(
  db: Db,
  name: ScenarioName,
  options: SeedOptions = {},
): Promise<Graph> {
  const { seed = 1, reset = true, allowInvalid = false } = options;
  const scenario = scenarios[name];
  const graph = scenario.build(seededFaker(seed));

  const violations = graphViolations(graph);

  if (violations.length > 0 && !allowInvalid) {
    throw new Error(`refused to seed '${name}', nothing written:\n  ${violations.join('\n  ')}`);
  }

  await db.transaction(async (tx) => {
    if (reset) {
      // Children first: their foreign keys point at courses.
      await tx.delete(courseAssessments);
      await tx.delete(coursePrerequisites);
      await tx.delete(courseHistory);
      await tx.delete(outbox);
      await tx.delete(courses);
      await tx.delete(institutions);
    }

    if (graph.institutions.length > 0) {
      await tx.insert(institutions).values(
        graph.institutions.map(({ features, ...institution }) => ({
          ...institution,
          useExternalCode: features.useExternalCode,
        })),
      );
    }

    if (graph.courses.length > 0) {
      await tx
        .insert(courses)
        .values(
          graph.courses.map((course) =>
            toRow(course, { createdAt: REFERENCE_DATE, updatedAt: REFERENCE_DATE }),
          ),
        );
    }

    // After every course: a prerequisite row must name a stored one.
    for (const course of graph.courses) {
      await writeChildren(course, tx);
    }
  });

  return graph;
}
