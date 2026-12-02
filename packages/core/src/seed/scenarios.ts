import type { Faker } from '@faker-js/faker';
import { buildCourse, buildInstitution, code } from './builders.ts';
import type { Graph } from './builders.ts';

/**
 * A named database state. `build` gets a seeded faker, so the same seed always builds the same
 * rows, ids included. `invalid` scenarios hold a state the rules refuse today but legacy
 * data can contain; seeding one needs `allowInvalid`.
 */
export type Scenario = {
  description: string;
  invalid?: true;
  build: (f: Faker) => Graph;
};

export const scenarios = {
  'university-catalogue': {
    description: 'One university with three valid courses.',
    build: (f) => {
      const institution = buildInstitution(f);

      return {
        institutions: [institution],
        courses: [
          buildCourse(f, institution),
          buildCourse(f, institution),
          buildCourse(f, institution),
        ],
      };
    },
  },

  'course-with-previous-codes': {
    description:
      'One university and a course renumbered twice, holding two previous codes, for identifier clash checks.',
    build: (f) => {
      const institution = buildInstitution(f);

      return {
        institutions: [institution],
        courses: [buildCourse(f, institution, { previousCodes: [code(f), code(f)] })],
      };
    },
  },

  'training-provider': {
    description: 'A training provider: courses need no assessment to be complete.',
    build: (f) => {
      const institution = buildInstitution(f, { kind: 'TrainingProvider' });

      return {
        institutions: [institution],
        courses: [buildCourse(f, institution, { assessments: [] })],
      };
    },
  },

  'external-code-institution': {
    description: 'An institution allowed to use external codes, with one course that does.',
    build: (f) => {
      const institution = buildInstitution(f, { features: { useExternalCode: true } });

      const course = buildCourse(f, institution, {
        useExternalCode: true,
        externalCode: `EXT-${f.string.numeric(8)}`,
      });

      return { institutions: [institution], courses: [course] };
    },
  },

  'two-institutions-same-code': {
    description:
      'Two institutions each holding a course with the same code. Allowed: codes are unique per institution.',
    build: (f) => {
      const shared = code(f);
      const [a, b] = [buildInstitution(f), buildInstitution(f)];

      return {
        institutions: [a, b],
        courses: [buildCourse(f, a, { code: shared }), buildCourse(f, b, { code: shared })],
      };
    },
  },

  'previous-code-clash-incident': {
    description:
      "One course's code is another course's previous code. The rules refuse this, but the legacy spreadsheet import writes straight to the table and skips them; no index can see across the two columns.",
    invalid: true,
    build: (f) => {
      const institution = buildInstitution(f);
      const shared = code(f);

      return {
        institutions: [institution],
        courses: [
          buildCourse(f, institution, { code: shared }),
          buildCourse(f, institution, { previousCodes: [shared] }),
        ],
      };
    },
  },
} satisfies Record<string, Scenario>;

export type ScenarioName = keyof typeof scenarios;

export const isScenarioName = (name: string): name is ScenarioName =>
  Object.hasOwn(scenarios, name);
