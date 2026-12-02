/**
 * The course rules, ported from the save hook in the legacy admin app's course model.
 * Every function here is pure: data in, data out, no database, no clock.
 */
import type { Violation } from './errors.ts';
import { CourseInput, Uuid as UuidSchema } from './schema.ts';
import type { Clashes, Course, Institution, Uuid } from './schema.ts';

const unique = (values: ReadonlyArray<string>) => [...new Set(values)];

/**
 * Legacy tests strings for truthiness, so `''` counts as missing everywhere it does there.
 * Every string check in this file goes through here to keep that one meaning.
 */
export const present = (value: string | null | undefined): value is string =>
  value !== undefined && value !== null && value !== '';

/** A course code as stored: letters and digits only, upper case. `cs 101` and `CS-101` are `CS101`. */
export const normaliseCode = (code: string): string =>
  code.replaceAll(/[^a-zA-Z0-9]/g, '').toUpperCase();

/** Legacy clears blank strings on subdocuments: an empty name means "not set". */
const clearBlankName = <T extends { name?: string | undefined }>(assessment: T): T => ({
  ...assessment,
  name: present(assessment.name) ? assessment.name : undefined,
});

const round = (value: number, places: number) =>
  Math.round((value + Number.EPSILON) * 10 ** places) / 10 ** places;

/** Shape-only changes. */
export function normalise(course: Course): Course {
  const useExternalCode = course.useExternalCode;
  const code = present(course.code) ? normaliseCode(course.code) : course.code;

  return {
    ...course,
    credits: course.credits === undefined ? undefined : Math.round(course.credits),
    code: useExternalCode ? null : code,
    externalCode: useExternalCode && present(course.externalCode) ? course.externalCode : null,
    previousCodes: unique(course.previousCodes.map((value) => normaliseCode(value))),
    programmes: unique(course.programmes),
    assessments: course.assessments.map(clearBlankName),
  };
}

/** A new course sent without credits takes the institution's default. */
export function withInstitutionDefaults(
  course: Course,
  institution: Institution,
  isNew: boolean,
): Course {
  if (!isNew || course.credits !== undefined || institution.defaultCredits === undefined) {
    return course;
  }

  return { ...course, credits: institution.defaultCredits };
}

/** Weights round to 4 places each, the total to 2, so 33.3333 x 3 still totals 100. */
export function totalWeight(assessments: ReadonlyArray<{ weight?: number | undefined }>): number {
  const total = assessments.reduce(
    (sum, line) => sum + (line.weight === undefined ? 0 : round(line.weight, 4)),
    0,
  );

  return round(total, 2);
}

/** Fields computed from the rest of the course. */
export function derive(course: Course): Course {
  return { ...course, totalWeight: totalWeight(course.assessments) };
}

/** Each soft rule's code and the exact legacy message it stores in `validationErrors`. */
export const SOFT_RULES = {
  EXTERNAL_CODE_REQUIRED: 'An external code is required',
  CODE_REQUIRED: 'A course code is required',
  TITLE_REQUIRED: 'A title is required',
  ASSESSMENT_REQUIRED: 'At least one assessment is required',
} as const;

export type WarningCode = keyof typeof SOFT_RULES | 'OTHER';

/** A soft rule a saved course breaks, with a code callers can branch on. */
export type Warning = { code: WarningCode; message: string };

const SOFT_RULE_CODES = [
  'EXTERNAL_CODE_REQUIRED',
  'CODE_REQUIRED',
  'TITLE_REQUIRED',
  'ASSESSMENT_REQUIRED',
] as const satisfies ReadonlyArray<keyof typeof SOFT_RULES>;

const CODE_OF = new Map<string, WarningCode>(
  SOFT_RULE_CODES.map((code) => [SOFT_RULES[code], code]),
);

/**
 * Stored messages as warnings. Legacy stores only the messages, so the code is looked up from
 * them; a message this table does not know (legacy changed its wording) is OTHER.
 */
export const warningsOf = (validationErrors: ReadonlyArray<string>): Array<Warning> =>
  validationErrors.map((message) => ({ code: CODE_OF.get(message) ?? 'OTHER', message }));

/**
 * Soft rules: the course still saves, flagged `valid: false`, so a registrar can save a draft
 * and finish it later. Legacy runs these before normalising, so `code` here is the raw value.
 */
export function softValidation(
  course: Pick<Course, 'useExternalCode' | 'externalCode' | 'code' | 'title' | 'assessments'>,
  institution: Institution,
): Array<string> {
  const errors: Array<string> = [];

  if (course.useExternalCode && !present(course.externalCode)) {
    errors.push(SOFT_RULES.EXTERNAL_CODE_REQUIRED);
  } else if (!course.useExternalCode && !present(course.code)) {
    errors.push(SOFT_RULES.CODE_REQUIRED);
  }

  if (!present(course.title)) {
    errors.push(SOFT_RULES.TITLE_REQUIRED);
  }

  // Training providers run unassessed courses (a safety briefing, a workshop).
  if (institution.kind !== 'TrainingProvider' && course.assessments.length === 0) {
    errors.push(SOFT_RULES.ASSESSMENT_REQUIRED);
  }

  return errors;
}

function externalCodeViolations(
  course: Course,
  institution: Institution,
  clashes: Clashes,
): Array<Violation> {
  const violations: Array<Violation> = [];

  if (course.useExternalCode && !institution.features.useExternalCode) {
    violations.push({
      code: 'EXTERNAL_CODE_NOT_ALLOWED',
      message: 'External codes cannot be used for this institution.',
    });
  }

  if (present(clashes.externalCode) && present(course.externalCode)) {
    violations.push({
      code: 'DUPLICATE_EXTERNAL_CODE',
      message: `The external code '${course.externalCode}' matches the external code on course: ${clashes.externalCode}`,
      courseId: clashes.externalCode,
    });
  }

  return violations;
}

function clashViolations(course: Course, clashes: Clashes): Array<Violation> {
  const code = course.code ?? '';

  const holders: Array<[string | undefined, Violation['code'], string]> = [
    [clashes.codeAsCode, 'DUPLICATE_CODE', `The code '${code}' matches the code on course: `],
    [
      clashes.codeAsPreviousCode,
      'CODE_MATCHES_PREVIOUS_CODE',
      `The code '${code}' matches a previous code on course: `,
    ],
    ...clashes.previousCodes.flatMap((clash): typeof holders => [
      [
        clash.asPreviousCode,
        'DUPLICATE_PREVIOUS_CODE',
        `The previous code '${clash.previousCode}' matches a previous code on course: `,
      ],
      [
        clash.asCode,
        'PREVIOUS_CODE_MATCHES_CODE',
        `The previous code '${clash.previousCode}' matches the code on course: `,
      ],
    ]),
  ];

  return holders.flatMap(([holder, violationCode, message]) =>
    present(holder)
      ? [{ code: violationCode, message: `${message}${holder}`, courseId: holder }]
      : [],
  );
}

/** Identifier rules; legacy reports all of these together, in this order. */
export function identifierViolations(
  course: Course,
  institution: Institution,
  clashes: Clashes,
): Array<Violation> {
  return [
    ...externalCodeViolations(course, institution, clashes),
    ...clashViolations(course, clashes),
  ];
}

const hasDuplicate = (values: ReadonlyArray<string | undefined>) =>
  new Set(values).size !== values.length;

/**
 * Assessment and prerequisite rules. Legacy chains them with callbacks and surfaces only the
 * first failure, so this returns at most one violation.
 */
const isId = (value: unknown): value is string => UuidSchema.safeParse(value).success;

export function structureViolation(
  course: Course,
  missingPrerequisites: ReadonlyArray<string> = [],
): Violation | undefined {
  if (hasDuplicate(course.assessments.map((a) => a.name?.toLowerCase()))) {
    return {
      code: 'DUPLICATE_ASSESSMENT',
      message: 'A course can only have one assessment of each name.',
    };
  }

  if (course.assessments.some((a) => !present(a.name) || a.weight === undefined)) {
    return {
      code: 'INVALID_ASSESSMENT',
      message: 'Every assessment needs a name and a weight',
    };
  }

  if (course.prerequisites.some((p) => !present(p.courseId) || p.courseId === course.id)) {
    return {
      code: 'INVALID_PREREQUISITE',
      message: 'A prerequisite must name another course',
    };
  }

  if (
    course.prerequisites.some((p) => !isId(p.courseId) || missingPrerequisites.includes(p.courseId))
  ) {
    return {
      code: 'INVALID_PREREQUISITE',
      message: 'A prerequisite must name a course that exists',
    };
  }

  if (hasDuplicate(course.prerequisites.map((p) => p.courseId))) {
    return {
      code: 'DUPLICATE_PREREQUISITE',
      message: 'A prerequisite can only be listed once.',
    };
  }

  // Zero assessments is a draft (a soft rule); some that do not add up is a broken course.
  if (course.assessments.length > 0 && totalWeight(course.assessments) !== 100) {
    return {
      code: 'WEIGHTS_MUST_TOTAL_100',
      message: `Assessment weights must total 100, not ${totalWeight(course.assessments)}`,
    };
  }

  return undefined;
}

/** Every hard rule, in legacy order: identifier rules first, then the first structure failure. */
export function hardViolations(
  course: Course,
  institution: Institution,
  clashes: Clashes,
): Array<Violation> {
  const identifiers = identifierViolations(course, institution, clashes);

  if (identifiers.length > 0) {
    return identifiers;
  }

  const structure = structureViolation(course, clashes.missingPrerequisites);

  return structure === undefined ? [] : [structure];
}

export type ClashCandidate = {
  id: string;
  code?: string | null | undefined;
  previousCodes?: ReadonlyArray<string> | undefined;
  externalCode?: string | null | undefined;
};

/**
 * Which other courses hold this course's identifiers. Legacy runs one `findOne` per check; the
 * store runs one query and this picks the first candidate for each check.
 */
export function clashesFrom(course: Course, candidates: ReadonlyArray<ClashCandidate>): Clashes {
  const holding = (match: (c: ClashCandidate) => boolean) =>
    candidates.find((candidate) => match(candidate))?.id;

  const code = present(course.code) && !course.useExternalCode ? course.code : undefined;

  const clashes: Clashes = {
    previousCodes: course.previousCodes.map((previousCode) => {
      const asPreviousCode = holding((c) => c.previousCodes?.includes(previousCode) ?? false);
      const asCode = holding((c) => c.code === previousCode);

      return {
        previousCode,
        ...(asPreviousCode !== undefined && { asPreviousCode }),
        ...(asCode !== undefined && { asCode }),
      };
    }),
  };

  const codeAsCode = code === undefined ? undefined : holding((c) => c.code === code);

  const codeAsPreviousCode =
    code === undefined ? undefined : holding((c) => c.previousCodes?.includes(code) ?? false);

  const externalCode =
    course.useExternalCode && present(course.externalCode)
      ? holding((c) => c.externalCode === course.externalCode)
      : undefined;

  return {
    ...clashes,
    ...(codeAsCode !== undefined && { codeAsCode }),
    ...(codeAsPreviousCode !== undefined && { codeAsPreviousCode }),
    ...(externalCode !== undefined && { externalCode }),
  };
}

/** The fields a caller sets. A save takes every one of them from the input. */
const INPUT_FIELDS = new Set(Object.keys(CourseInput.shape));

/**
 * What a save keeps from the stored course: the fields the server works out (`createdBy`,
 * `createdAt`...) and the legacy fields /v1 does not expose (`enrolledCount`...). Never a
 * field the caller sets, so one the input leaves out is cleared: a save is a full replace.
 */
const serverFields = (course: Course) =>
  Object.fromEntries(Object.entries(course).filter(([key]) => !INPUT_FIELDS.has(key)));

/**
 * Starts a course from the input. A replace (PUT) clears any input field the caller omits; a
 * partial update (PATCH) sends a full input built from the stored course first, see
 * update-course.ts.
 */
export function merge(input: CourseInput, existing: Course | undefined, id: Uuid): Course {
  return {
    ...(existing && serverFields(existing)),
    totalWeight: existing?.totalWeight ?? 0,
    valid: existing?.valid ?? false,
    validationErrors: existing?.validationErrors ?? [],
    ...input,
    id,
  };
}
