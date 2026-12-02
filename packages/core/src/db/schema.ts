/**
 * The tables, as Drizzle declares them. No triggers, no defaults that encode a rule: every rule
 * lives in the core. The constraints here are the backstop the rules cannot be, because a rule
 * checks before a write and two writes can race between check and write.
 *
 * `drizzle-kit generate` turns changes here into SQL migrations in ../../drizzle/.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { HistoryOp } from '../courses/history.ts';

/** Fields the legacy app keeps that /v1 does not model: any JSON, parsed before it is written. */
export const LegacyFields = z.record(z.string(), z.json());

export type LegacyFields = z.infer<typeof LegacyFields>;

/** Milliseconds, like a JavaScript Date: the ETag is updated_at, so it must round-trip exactly. */
const instant = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const institutions = pgTable('institutions', {
  id: uuid('id').primaryKey(),
  name: text('name'),
  kind: text('kind'),
  defaultCredits: integer('default_credits'),
  useExternalCode: boolean('use_external_code').notNull().default(false),
});

export const courses = pgTable(
  'courses',
  {
    id: uuid('id').primaryKey(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    title: text('title'),
    department: text('department'),
    level: text('level'),
    code: text('code'),
    credits: integer('credits'),
    previousCodes: text('previous_codes')
      .array()
      .notNull()
      .default(sql`'{}'`),
    programmes: text('programmes')
      .array()
      .notNull()
      .default(sql`'{}'`),
    useExternalCode: boolean('use_external_code').notNull().default(false),
    externalCode: text('external_code'),
    totalWeight: doublePrecision('total_weight').notNull().default(0),
    valid: boolean('valid').notNull().default(false),
    validationErrors: text('validation_errors')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Fields the legacy app keeps on a course that /v1 does not model (enrolledCount...). */
    extra: jsonb('extra').$type<LegacyFields>().notNull().default({}),
    createdBy: uuid('created_by'),
    lastModifiedBy: uuid('last_modified_by'),
    createdAt: instant('created_at'),
    updatedAt: instant('updated_at'),
  },
  (t) => [
    // The DUPLICATE_CODE rule, made impossible to race. Previous codes stay a rule: a unique
    // index cannot compare one row's code with another row's array.
    uniqueIndex('courses_institution_code_key')
      .on(t.institutionId, t.code)
      .where(sql`${t.code} is not null`),
    uniqueIndex('courses_institution_external_code_key')
      .on(t.institutionId, t.externalCode)
      .where(sql`${t.externalCode} is not null`),
    index('courses_previous_codes_idx').using('gin', t.previousCodes),
  ],
);

/** How a course is marked. A child table, so a name is unique per course and rows keep their id. */
export const courseAssessments = pgTable(
  'course_assessments',
  {
    id: uuid('id').primaryKey(),
    courseId: uuid('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name'),
    weight: doublePrecision('weight'),
  },
  (t) => [uniqueIndex('course_assessments_name_key').on(t.courseId, sql`lower(${t.name})`)],
);

/** Courses a student must pass first: a foreign key, so a prerequisite always exists. */
export const coursePrerequisites = pgTable(
  'course_prerequisites',
  {
    courseId: uuid('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    prerequisiteId: uuid('prerequisite_id')
      .notNull()
      .references(() => courses.id),
    position: integer('position').notNull(),
    /** Fields the legacy app keeps on a prerequisite (minimumGrade...). */
    extra: jsonb('extra').$type<LegacyFields>().notNull().default({}),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.prerequisiteId] })],
);

/** One row per save that changed something: JSON Patch ops, each with the value it replaced. */
export const courseHistory = pgTable(
  'course_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: uuid('course_id').notNull(),
    institutionId: uuid('institution_id').notNull(),
    author: uuid('author').notNull(),
    at: instant('at').notNull(),
    ops: jsonb('ops').$type<Array<HistoryOp>>().notNull(),
  },
  (t) => [index('course_history_course_idx').on(t.courseId, t.at)],
);

/** Facts written in the same transaction as the change; a relay publishes them. */
export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    occurredAt: instant('occurred_at').notNull(),
    traceparent: text('traceparent'),
    publishedAt: instant('published_at'),
    attempts: integer('attempts').notNull().default(0),
    /** A relay's lease: no other relay claims the row before this time. */
    lockedUntil: instant('locked_until'),
    lastError: text('last_error'),
  },
  (t) => [
    index('outbox_pending_idx')
      .on(t.occurredAt)
      .where(sql`${t.publishedAt} is null`),
  ],
);

/**
 * One row per idempotent request, written in the save's transaction. The key is
 * `<userId>:<key>`, so a concurrent retry hits the primary key and its transaction aborts.
 * Rows older than a day are ignored, and a new request may take the key over.
 */
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: text('key').primaryKey(),
  fingerprint: text('fingerprint').notNull(),
  courseId: uuid('course_id').notNull(),
  createdAt: instant('created_at').notNull(),
});

/**
 * The legacy app's users, read only: the institutions a user may pick with the `institutionid`
 * header, and their rights per institution. This service never writes this table.
 */
export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  institutionIds: text('institution_ids').array(),
  rights: jsonb('rights'),
});
