import { Faker, en } from '@faker-js/faker';
import {
  clashesFrom,
  derive,
  hardViolations,
  normalise,
  softValidation,
} from '../courses/rules.ts';
import { Uuid } from '../courses/schema.ts';
import type { Institution, Course } from '../courses/schema.ts';

/** Every date faker makes is relative to this, so a seed rebuilds the same dates on any day. */
export const REFERENCE_DATE = new Date('2026-01-01T00:00:00.000Z');

/**
 * A faker of our own, seeded. Never the global `faker`: tests run in parallel, and one test
 * reseeding the global would change another test's data.
 */
export function seededFaker(seed: number): Faker {
  const f = new Faker({ locale: [en] });
  f.seed(seed);
  f.setDefaultRefDate(REFERENCE_DATE);

  return f;
}

/** A new id, as the core holds them: parsed once here, so builders and tests never cast. */
export const uuid = (f: Faker): Uuid => Uuid.parse(f.string.uuid());

export type InstitutionSeed = Institution & { name: string };

export function buildInstitution(
  f: Faker,
  overrides: Partial<InstitutionSeed> = {},
): InstitutionSeed {
  return {
    id: uuid(f),
    name: `${f.company.name()} ${f.string.alphanumeric(4)}`,
    kind: 'University',
    defaultCredits: 15,
    features: { useExternalCode: false },
    ...overrides,
  };
}

const DEPARTMENTS = ['Computer Science', 'Mathematics', 'History', 'Biology', 'Economics'];

/** A course code as stored: three letters and three digits, `CSC204`. */
export const code = (f: Faker): string =>
  `${f.string.alpha({ length: 3, casing: 'upper' })}${f.string.numeric(3)}`;

/**
 * A course as the product would have saved it: built, then run through the same rules
 * `saveCourse` uses, so its derived fields are right. Throws when the course breaks a hard rule,
 * A graph the rules refuse (two courses sharing a code) is built from valid courses; seedScenario
 * checks the whole graph and `allowInvalid` lets it through for incident reproduction.
 */
export function buildCourse(
  f: Faker,
  institution: Institution,
  overrides: Partial<Course> = {},
): Course {
  const draft: Course = {
    id: uuid(f),
    institutionId: institution.id,
    title: `${f.word.adjective()} ${f.word.noun()}`.replace(/^./, (c) => c.toUpperCase()),
    department: f.helpers.arrayElement(DEPARTMENTS),
    level: 'Undergraduate',
    code: code(f),
    credits: f.helpers.arrayElement([10, 15, 20, 30]),
    previousCodes: [],
    programmes: [],
    assessments: [
      { name: 'Exam', weight: 60 },
      { name: 'Coursework', weight: 40 },
    ],
    prerequisites: [],
    useExternalCode: false,
    totalWeight: 0,
    valid: false,
    validationErrors: [],
    ...overrides,
  };

  // saveCourse would give each assessment a random id; a faker id keeps the seed repeatable.
  draft.assessments = draft.assessments.map((assessment) => ({ id: uuid(f), ...assessment }));
  const validationErrors = softValidation(draft, institution);

  const course: Course = {
    ...derive(normalise(draft)),
    validationErrors,
    valid: validationErrors.length === 0,
  };

  const violations = hardViolations(course, institution, clashesFrom(course, []));

  if (violations.length > 0) {
    throw new Error(
      `buildCourse would make a course the product refuses: ${violations.map((v) => v.code).join(', ')}`,
    );
  }

  return course;
}

/** What a scenario puts in the database. */
export type Graph = { institutions: Array<InstitutionSeed>; courses: Array<Course> };
