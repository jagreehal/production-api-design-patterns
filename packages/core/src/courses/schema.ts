import { z } from 'zod';

/**
 * Every id: a UUID, as Postgres stores it. Branded: a plain string does not compile where an id
 * is expected, so code past the boundary never checks one again.
 */
export const Uuid = z.uuid().brand<'Uuid'>();

export type Uuid = z.infer<typeof Uuid>;

/**
 * One assessed component: an exam, coursework, a project. A row of its own, with an id that
 * survives a save: without it each save would mint new ids and every history entry would record
 * them changing. saveCourse gives a new row its id.
 */
export const Assessment = z.object({
  id: Uuid.optional(),
  name: z.string().optional(),
  weight: z.number().optional(),
});

/** Another course a student must pass first. */
export const Prerequisite = z.looseObject({
  courseId: z.string().optional(),
});

/**
 * Caps on what a caller sends, so no single save is unbounded work: every previous code goes
 * into the clash query, and text lands on every transcript. Stored courses are not held to them.
 */
export const COURSE_LIMITS = { text: 500, identifier: 100, previousCodes: 100 } as const;

/** An assessment as a caller sends it: a weight is a percentage of the final mark. */
const AssessmentInput = Assessment.extend({ weight: z.number().min(0).max(100).optional() });

/** What a caller may send when creating or replacing a course. */
export const CourseInput = z.object({
  institutionId: Uuid,
  title: z.string().max(COURSE_LIMITS.text).optional(),
  department: z.string().max(COURSE_LIMITS.text).optional(),
  level: z.string().optional(),
  code: z.string().nullable().optional(),
  credits: z.number().nonnegative().optional(),
  previousCodes: z
    .array(z.string().max(COURSE_LIMITS.identifier))
    .max(COURSE_LIMITS.previousCodes)
    .default([]),
  programmes: z.array(z.string()).default([]),
  assessments: z.array(AssessmentInput).default([]),
  prerequisites: z.array(Prerequisite).default([]),
  useExternalCode: z.boolean().default(false),
  externalCode: z.string().nullable().optional(),
});

export type CourseInput = z.infer<typeof CourseInput>;

/**
 * A course as the core sees it: the input fields, the fields the rules derive, and every other
 * field a legacy document carries (enrolledCount, roomBookings...). Loose, so a replace never
 * drops a field this service does not know about.
 *
 * It describes what is stored, so it does not re-apply rules that only bind new input: a legacy
 * course with negative credits or a title over COURSE_LIMITS still reads (and a partial update
 * keeps it, as legacy would), while CourseInput refuses a new one.
 */
export const Course = z.looseObject({
  ...CourseInput.shape,
  title: z.string().optional(),
  department: z.string().optional(),
  credits: z.number().optional(),
  previousCodes: z.array(z.string()).default([]),
  assessments: z.array(Assessment).default([]),
  id: Uuid,
  totalWeight: z.number().default(0),
  valid: z.boolean().default(false),
  validationErrors: z.array(z.string()).default([]),
  createdBy: Uuid.optional(),
  lastModifiedBy: Uuid.optional(),
});

export type Course = z.infer<typeof Course>;

/** The slice of an institution the course rules read. */
export const Institution = z.object({
  id: Uuid,
  /** 'School', 'University' or 'TrainingProvider'. Training providers run unassessed courses. */
  kind: z.string().optional(),
  /** Credits a new course gets when it is sent without any. */
  defaultCredits: z.number().optional(),
  features: z
    .object({ useExternalCode: z.boolean().default(false) })
    .default({ useExternalCode: false }),
});

export type Institution = z.infer<typeof Institution>;

/** Other courses of the same institution that already hold an identifier this course wants. */
export type Clashes = {
  codeAsCode?: string;
  codeAsPreviousCode?: string;
  externalCode?: string;
  previousCodes: Array<{ previousCode: string; asPreviousCode?: string; asCode?: string }>;
  /** Prerequisites that name no stored course. */
  missingPrerequisites?: Array<string>;
};
