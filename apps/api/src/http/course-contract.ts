/**
 * Anti-corruption layer between HTTP and the core. These schemas are the public contract
 * (contracts/openapi.json is built from them); the core's schemas are not. A core change reaches
 * clients only if someone changes this file, and contract.test.ts fails when the document moves.
 */
import { z } from 'zod';
import { Uuid, COURSE_LIMITS, CourseInput } from '@catalogue/core';
import type { Course, CourseChanges } from '@catalogue/core';

/** Shown in the contract on both the request and the response schema. */
const EXAMPLES = {
  title: ['Introduction to Algorithms'],
  department: ['Computer Science'],
  previousCodes: [['CS100', 'COMP1001']],
} as const;

const AssessmentBody = z.object({
  id: Uuid.optional().describe(
    'The row id. Send it back unchanged to keep the row (and its history); omit it for a new row.',
  ),
  name: z
    .string()
    .optional()
    .describe('What is assessed: Exam, Coursework, Project. Once per course, ignoring case.'),
  weight: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "The assessment's share of the final mark, as a percentage. A course's weights must total 100 (422 WEIGHTS_MUST_TOTAL_100). Zero is allowed, for a formative assessment.",
    ),
});

/**
 * Stored rows, which legacy also writes, may hold a weight outside 0-100. The view reads them;
 * sending one back in a save is refused.
 */
const AssessmentView = AssessmentBody.extend({
  weight: z
    .number()
    .optional()
    .describe(
      'Percentage of the final mark. Courses written by the legacy app may hold a value outside 0-100.',
    ),
});

/** Keys JavaScript or the legacy app's query builder treat specially: prototype setters, operators, dotted paths. */
const UNSAFE_KEY = /^\$|\.|^(__proto__|constructor|prototype)$/;

const Prerequisite = z.looseObject({
  courseId: z
    .string()
    .optional()
    .describe('The course a student must pass first. Another course, once per list.'),
});

type Prerequisite = z.infer<typeof Prerequisite>;

/**
 * True when any key, at any depth (inside arrays too), is one the legacy app or JavaScript treats
 * specially. JSON.stringify's replacer is called with every key the row carries, the same
 * walk the stored document gets, so nothing is missed and nothing is re-implemented.
 */
const hasUnsafeKey = (row: Prerequisite): boolean => {
  let unsafe = false;

  JSON.stringify(row, (key: string, nested: z.core.util.JSONType) => {
    unsafe ||= UNSAFE_KEY.test(key);

    return nested;
  });

  return unsafe;
};

/** Legacy prerequisites carry arbitrary fields (minimumGrade...), and a replace must keep them, but never unsafe keys. */
const PrerequisiteBody = Prerequisite.refine((row) => !hasUnsafeKey(row), {
  message: 'field names must not start with $, contain a dot, or be __proto__, at any depth',
});

/**
 * Every field a client sets on a course, described once, with no defaults. CourseBody (POST, PUT)
 * adds the defaults a full course needs; CourseChanges (PATCH) makes every field optional, and a
 * default there would overwrite stored values the client never sent.
 */
const courseFields = {
  institutionId: Uuid.describe(
    'The institution (school, university or training provider) that owns the course. Fixed once the course exists: a save naming another institution answers 409 INSTITUTION_MISMATCH.',
  ),
  title: z
    .string()
    .max(COURSE_LIMITS.text)
    .optional()
    .describe('Missing makes the course incomplete (valid: false).')
    .meta({ examples: [...EXAMPLES.title] }),
  department: z
    .string()
    .max(COURSE_LIMITS.text)
    .optional()
    .describe('The department that teaches the course, as it reads on transcripts.')
    .meta({ examples: [...EXAMPLES.department] }),
  level: z
    .string()
    .optional()
    .describe(
      "The course's level. Known values: Undergraduate, Postgraduate, A-level, Foundation; institutions may use others, so do not reject an unknown one.",
    )
    .meta({ examples: ['Undergraduate', 'Postgraduate'] }),
  code: z
    .string()
    .nullable()
    .optional()
    .describe(
      "The institution's course code. Stored upper case with separators removed (cs-101 becomes CS101). Unique per institution across codes and previousCodes. Missing makes the course incomplete unless useExternalCode is true. Set to null when the course uses an external code.",
    )
    .meta({ examples: ['CS101'] }),
  credits: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      "Credit value, rounded to a whole number on save. A new course sent without credits takes the institution's default.",
    )
    .meta({ examples: [15] }),
  previousCodes: z
    .array(z.string().max(COURSE_LIMITS.identifier))
    .max(COURSE_LIMITS.previousCodes)
    .describe(
      'Codes the course had before a renumbering, so old transcripts still find it. Normalised like code; duplicates are dropped on save. Each must be unique per institution across codes and previousCodes.',
    )
    .meta({ examples: [...EXAMPLES.previousCodes] }),
  programmes: z
    .array(z.string())
    .describe('The programmes (degrees, diplomas) this course counts towards.'),
  assessments: z
    .array(AssessmentBody)
    .describe(
      'How the course is marked. Weights must total 100. A course with none is incomplete, except at a training provider.',
    ),
  prerequisites: z
    .array(PrerequisiteBody)
    .describe(
      'Courses a student must pass first. Fields beyond courseId are kept as sent; field names must not start with $, contain a dot, or be __proto__, at any depth.',
    ),
  useExternalCode: z
    .boolean()
    .describe(
      'Identify the course by externalCode instead of a course code. Only for institutions with the external code feature (otherwise 422 EXTERNAL_CODE_NOT_ALLOWED). True clears code; false clears externalCode.',
    ),
  externalCode: z
    .string()
    .nullable()
    .optional()
    .describe(
      "The course's code in an external catalogue (an exam board's, a national register's), used when useExternalCode is true. Unique per institution.",
    ),
};

/** What a client sends to create a course (POST) or replace one (PUT): the whole course. */
export const CourseBody = z
  .object({
    ...courseFields,
    previousCodes: courseFields.previousCodes.default([]),
    programmes: courseFields.programmes.default([]),
    assessments: courseFields.assessments.default([]),
    prerequisites: courseFields.prerequisites.default([]),
    useExternalCode: courseFields.useExternalCode.default(false),
  })
  .meta({
    id: 'CourseInput',
    description:
      'A whole course. On PUT, every field here replaces the stored one, and a field left out is cleared (lists become empty). Fields /v1 does not expose (enrolledCount, roomBookings) are kept.',
  });

export type CourseBody = z.infer<typeof CourseBody>;

/** What a client sends to change some fields of a course (PATCH). */
export const CourseChangesBody = z.object(courseFields).partial().meta({
  id: 'CourseChanges',
  description:
    'The fields to change. A field left out keeps its stored value, lists included; a list that is sent replaces the stored list whole. null clears a nullable field.',
});

export type CourseChangesBody = z.infer<typeof CourseChangesBody>;

/**
 * What a client gets back. Fields the core holds and this does not name never leave the API.
 * It describes stored data, which legacy also writes, so it drops the rules that bind only new
 * input: a legacy course with negative credits, an odd weight, a title over the limit, or an odd
 * prerequisite key still reads. Sending any of them back in a save is refused by CourseBody.
 */
export const CourseView = CourseBody.extend({
  title: z
    .string()
    .optional()
    .describe(courseFields.title.description ?? '')
    .meta({ examples: [...EXAMPLES.title] }),
  department: z
    .string()
    .optional()
    .describe(courseFields.department.description ?? '')
    .meta({ examples: [...EXAMPLES.department] }),
  previousCodes: z
    .array(z.string())
    .default([])
    .describe(courseFields.previousCodes.description ?? '')
    .meta({ examples: [...EXAMPLES.previousCodes] }),
  assessments: z
    .array(AssessmentView)
    .default([])
    .describe(courseFields.assessments.description ?? ''),
  prerequisites: z
    .array(Prerequisite)
    .default([])
    .describe(courseFields.prerequisites.description ?? ''),
  credits: z
    .number()
    .int()
    .optional()
    .describe(
      'Credit value, a whole number. Courses written by the legacy app may hold a negative value; saving one back is refused.',
    )
    .meta({ examples: [15] }),
  id: Uuid.describe('The course id. Use it in /v1/courses/{id}.'),
  totalWeight: z
    .number()
    .describe('Worked out on save: the sum of the assessment weights, to 2 places.'),
  valid: z
    .boolean()
    .describe(
      "false when the course is incomplete (the admin app's Drafts filter). Incomplete courses cannot be timetabled.",
    ),
  validationErrors: z
    .array(z.string())
    .describe(
      "Why the course is incomplete, in the legacy app's wording. Use warnings in a save's response instead: it carries a code to branch on.",
    )
    .meta({ deprecated: true }),
  createdAt: z.iso
    .datetime()
    .optional()
    .describe('When the course was created. Absent on some courses the legacy app wrote.')
    .meta({ examples: ['2026-06-01T09:30:00.000Z'] }),
  updatedAt: z.iso
    .datetime()
    .optional()
    .describe(
      'When the course was last saved, by /v1 or by the legacy app. For ordering; use the ETag for If-Match.',
    )
    .meta({ examples: ['2026-06-01T09:30:04.512Z'] }),
  createdBy: Uuid.optional().describe('The user who created the course.'),
  lastModifiedBy: Uuid.optional().describe('The user who last saved the course.'),
}).meta({
  id: 'Course',
  description:
    'A course as stored. Its ETag (returned in the ETag header) is what If-Match takes on PUT and PATCH.',
});

export type CourseView = z.infer<typeof CourseView>;

/** HTTP body to core input. */
export const toCourseInput = (body: CourseBody): CourseInput => CourseInput.parse(body);

/**
 * PATCH body to core changes. Not parsed by CourseInput: its defaults would turn every list the
 * client left out into an empty one.
 */
export const toCourseChanges = (body: CourseChangesBody): CourseChanges => body;

/** The timestamps ride as Dates on the loose core course; anything else (none, on some legacy courses) is left out. */
const StoredDate = z.date();

/** core course to HTTP view: parsing drops every field the view does not name. */
export const toCourseView = (course: Course): CourseView =>
  CourseView.parse({
    ...course,
    createdAt: StoredDate.safeParse(course['createdAt']).data?.toISOString(),
    updatedAt: StoredDate.safeParse(course['updatedAt']).data?.toISOString(),
  });
