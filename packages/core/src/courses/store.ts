import { err, ok, tryAsync } from 'awaitly';
import type { AsyncResult } from 'awaitly';
import { and, arrayOverlaps, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/connection.ts';
import {
  courseAssessments,
  courseHistory,
  coursePrerequisites,
  courses,
  idempotencyKeys,
  institutions,
  LegacyFields,
  outbox,
} from '../db/schema.ts';
import { clashesFrom, present } from './rules.ts';
import { DbError } from './errors.ts';
import { Course, Institution, Uuid } from './schema.ts';
import type { Clashes } from './schema.ts';
import type { FindCoursesDeps, ListCourses } from './find-courses.ts';
import type { IdempotencyRecord, CourseStore, CourseWrite, WriteOutcome } from './save-course.ts';

type CourseRow = typeof courses.$inferSelect;

/** Any row this store reads into a core type. */
type StoredRow = CourseRow &
  typeof courseAssessments.$inferSelect &
  typeof institutions.$inferSelect;

/** Rows older than this no longer hold their key: a new request may take it over. */
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/** Postgres leaves a column NULL; the core's Course leaves the field out. */
const withoutNulls = (row: Partial<StoredRow>) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

/** Courses with their assessments and prerequisites, in the order the rows were given. */
async function withChildren(db: Db, rows: Array<CourseRow>): Promise<Array<Course>> {
  if (rows.length === 0) {
    return [];
  }

  const ids = rows.map((row) => row.id);

  const [assessments, prerequisites] = await Promise.all([
    db
      .select()
      .from(courseAssessments)
      .where(inArray(courseAssessments.courseId, ids))
      .orderBy(asc(courseAssessments.position)),
    db
      .select()
      .from(coursePrerequisites)
      .where(inArray(coursePrerequisites.courseId, ids))
      .orderBy(asc(coursePrerequisites.position)),
  ]);

  return rows.map(({ extra, code, externalCode, ...row }) =>
    Course.parse({
      // Legacy fields first, so a column always wins over a stray key of the same name.
      ...extra,
      ...withoutNulls(row),
      // Nullable in the core too: the rules set null, so reading it back as null records no change.
      code,
      externalCode,
      assessments: assessments
        .filter((a) => a.courseId === row.id)
        .map(({ id, name, weight }) => withoutNulls({ id, name, weight })),
      prerequisites: prerequisites
        .filter((p) => p.courseId === row.id)
        .map((p) => ({ ...p.extra, courseId: p.prerequisiteId })),
    }),
  );
}

const COLUMNS = new Set(Object.keys(courses));

/** A course as its row: known fields to columns, every other field to `extra`. */
export function toRow(
  course: Course,
  timestamps: { createdAt: Date; updatedAt: Date },
): typeof courses.$inferInsert {
  const { assessments: _assessments, prerequisites: _prerequisites, ...fields } = course;

  const extra = LegacyFields.parse(
    Object.fromEntries(Object.entries(fields).filter(([key]) => !COLUMNS.has(key))),
  );

  return {
    id: course.id,
    institutionId: course.institutionId,
    title: course.title ?? null,
    department: course.department ?? null,
    level: course.level ?? null,
    code: course.code ?? null,
    credits: course.credits ?? null,
    previousCodes: course.previousCodes,
    programmes: course.programmes,
    useExternalCode: course.useExternalCode,
    externalCode: course.externalCode ?? null,
    totalWeight: course.totalWeight,
    valid: course.valid,
    validationErrors: course.validationErrors,
    extra,
    createdBy: course.createdBy ?? null,
    lastModifiedBy: course.lastModifiedBy ?? null,
    ...timestamps,
  };
}

const createdAtOf = (course: Course, fallback: Date): Date =>
  course['createdAt'] instanceof Date ? course['createdAt'] : fallback;

/** Thrown inside the transaction to roll it back when the course changed since it was read. */
class StaleCourse extends Error {}

/** Postgres's unique_violation (23505), as the driver throws it or as Drizzle wraps it. */
const PgUniqueViolation = z.looseObject({ code: z.literal('23505') });
const UniqueViolation = PgUniqueViolation.or(z.looseObject({ cause: PgUniqueViolation }));

export type CourseStoreDeps = { db: Db };

/** Runs one database call; anything it throws (a driver error, a row the schema refuses) is a DbError. */
const dbCall = <T>(operation: string, call: () => Promise<T>): AsyncResult<T, DbError> =>
  tryAsync(call, (cause) => new DbError({ operation }, { cause }));

export const findCourse = (
  args: { courseId: Uuid },
  { db }: CourseStoreDeps,
): AsyncResult<Course | undefined, DbError> =>
  dbCall('findCourse', async () => {
    const rows = await db.select().from(courses).where(eq(courses.id, args.courseId));
    const [course] = await withChildren(db, rows);

    return course;
  });

export const findInstitution = (
  args: { institutionId: Uuid },
  { db }: CourseStoreDeps,
): AsyncResult<Institution | undefined, DbError> =>
  dbCall('findInstitution', async () => {
    const [row] = await db
      .select()
      .from(institutions)
      .where(eq(institutions.id, args.institutionId));

    return row === undefined
      ? undefined
      : Institution.parse({
          ...withoutNulls(row),
          features: { useExternalCode: row.useExternalCode },
        });
  });

export const findClashes = (
  { course }: { course: Course },
  { db }: CourseStoreDeps,
): AsyncResult<Clashes, DbError> =>
  dbCall('findClashes', async () => {
    const identifiers = [course.code, ...course.previousCodes].filter((value) => present(value));

    const matches = [
      ...(identifiers.length > 0
        ? [inArray(courses.code, identifiers), arrayOverlaps(courses.previousCodes, identifiers)]
        : []),
      ...(course.useExternalCode && present(course.externalCode)
        ? [eq(courses.externalCode, course.externalCode)]
        : []),
    ];

    const prerequisiteIds = course.prerequisites
      .map((p) => p.courseId)
      .filter((id): id is string => Uuid.safeParse(id).success);

    const [candidates, existing] = await Promise.all([
      matches.length === 0
        ? []
        : db
            .select({
              id: courses.id,
              code: courses.code,
              previousCodes: courses.previousCodes,
              externalCode: courses.externalCode,
            })
            .from(courses)
            .where(
              and(
                ne(courses.id, course.id),
                eq(courses.institutionId, course.institutionId),
                or(...matches),
              ),
            )
            .orderBy(asc(courses.createdAt), asc(courses.id)),
      prerequisiteIds.length === 0
        ? []
        : db.select({ id: courses.id }).from(courses).where(inArray(courses.id, prerequisiteIds)),
    ]);

    const found = new Set(existing.map((row) => row.id));

    return {
      ...clashesFrom(course, candidates),
      missingPrerequisites: prerequisiteIds.filter((id) => !found.has(id)),
    };
  });

/** Courses with no creation time (some legacy rows) sort first, as if created at the epoch. */
const createdOrEpoch = sql`coalesce(${courses.createdAt}, 'epoch'::timestamptz)`;

export const listCourses = (
  args: Parameters<ListCourses>[0],
  { db }: CourseStoreDeps,
): AsyncResult<Array<Course>, DbError> =>
  dbCall('listCourses', async () => {
    const values = args.identifiers === undefined ? undefined : [...args.identifiers];
    const { after } = args;

    const rows = await db
      .select()
      .from(courses)
      .where(
        and(
          eq(courses.institutionId, args.institutionId),
          values === undefined
            ? undefined
            : or(
                inArray(courses.code, values),
                arrayOverlaps(courses.previousCodes, values),
                inArray(courses.externalCode, values),
              ),
          args.valid === undefined ? undefined : eq(courses.valid, args.valid),
          // Keyset paging: rows after the last one sent, so a page never skips or repeats a row
          // when courses are added meanwhile, and page 50 costs what page 1 does.
          after === undefined
            ? undefined
            : sql`(${createdOrEpoch}, ${courses.id}) > (${new Date(after.at)}, ${after.id})`,
        ),
      )
      .orderBy(createdOrEpoch, asc(courses.id))
      .limit(args.limit);

    return withChildren(db, rows);
  });

export const findIdempotency = (
  args: { key: string; now: Date },
  { db }: CourseStoreDeps,
): AsyncResult<IdempotencyRecord | undefined, DbError> =>
  dbCall('findIdempotency', async () => {
    const [row] = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, args.key));

    return row === undefined || args.now.getTime() - row.createdAt.getTime() > IDEMPOTENCY_TTL_MS
      ? undefined
      : { fingerprint: row.fingerprint, courseId: Uuid.parse(row.courseId) };
  });

/**
 * The course, its children, its history entry and its fact, in one transaction. A stale
 * version, a taken idempotency key or a code another save took meanwhile is an outcome the save
 * reports; any other failure is a DbError.
 */
export async function writeCourse(
  write: CourseWrite,
  { db }: CourseStoreDeps,
): AsyncResult<WriteOutcome, DbError> {
  const { course, now } = write;

  try {
    await db.transaction(async (tx) => {
      if (write.idempotency !== undefined) {
        await claimIdempotencyKey(write, tx);
      }

      await writeRow(
        { write, row: toRow(course, { createdAt: createdAtOf(course, now), updatedAt: now }) },
        tx,
      );
      await writeChildren(course, tx);
      await writeHistoryAndFact(write, tx);
    });
  } catch (error) {
    if (error instanceof StaleCourse) {
      return ok('stale');
    }

    if (error instanceof DuplicateIdempotencyKey) {
      return ok('duplicate-key');
    }

    // Another save took the code (or the id) between this save's checks and its write.
    if (UniqueViolation.safeParse(error).success) {
      return ok('conflict');
    }

    return err(new DbError({ operation: 'writeCourse' }, { cause: error }));
  }

  return ok('written');
}

class DuplicateIdempotencyKey extends Error {}

/** Takes the key, or one whose day has passed; a live key means a concurrent retry got there first. */
async function claimIdempotencyKey(write: CourseWrite, tx: Db): Promise<void> {
  const { key, fingerprint } = write.idempotency ?? { key: '', fingerprint: '' };
  const expired = new Date(write.now.getTime() - IDEMPOTENCY_TTL_MS);
  const row = { key, fingerprint, courseId: write.course.id, createdAt: write.now };

  const taken = await tx
    .insert(idempotencyKeys)
    .values(row)
    .onConflictDoUpdate({
      target: idempotencyKeys.key,
      set: row,
      setWhere: sql`${idempotencyKeys.createdAt} < ${expired}`,
    })
    .returning({ key: idempotencyKeys.key });

  if (taken.length === 0) {
    throw new DuplicateIdempotencyKey();
  }
}

/** A create inserts; a replace matches the version it read, so a concurrent save fails it. */
async function writeRow(
  args: { write: CourseWrite; row: typeof courses.$inferInsert },
  tx: Db,
): Promise<void> {
  const { write, row } = args;

  if (write.expectedVersion === undefined) {
    await tx.insert(courses).values(row);

    return;
  }

  const version =
    write.expectedVersion === '0'
      ? isNull(courses.updatedAt)
      : eq(courses.updatedAt, new Date(Number(write.expectedVersion)));

  const updated = await tx
    .update(courses)
    .set(row)
    .where(and(eq(courses.id, row.id), version))
    .returning({ id: courses.id });

  if (updated.length === 0) {
    throw new StaleCourse();
  }
}

/** The lists are replaced whole, as a save replaces them; rows keep the ids saveCourse gave them. */
export async function writeChildren(course: Course, tx: Db): Promise<void> {
  await tx.delete(courseAssessments).where(eq(courseAssessments.courseId, course.id));
  await tx.delete(coursePrerequisites).where(eq(coursePrerequisites.courseId, course.id));

  if (course.assessments.length > 0) {
    await tx.insert(courseAssessments).values(
      course.assessments.map((assessment, position) => ({
        id: Uuid.parse(assessment.id),
        courseId: course.id,
        position,
        name: assessment.name ?? null,
        weight: assessment.weight ?? null,
      })),
    );
  }

  if (course.prerequisites.length > 0) {
    await tx.insert(coursePrerequisites).values(
      course.prerequisites.map(({ courseId, ...extra }, position) => ({
        courseId: course.id,
        prerequisiteId: Uuid.parse(courseId),
        position,
        extra: LegacyFields.parse(extra),
      })),
    );
  }
}

async function writeHistoryAndFact(write: CourseWrite, tx: Db): Promise<void> {
  const { course, now } = write;

  if (write.history.ops.length > 0) {
    await tx.insert(courseHistory).values({
      courseId: course.id,
      institutionId: course.institutionId,
      author: write.history.author,
      at: now,
      ops: write.history.ops,
    });
  }

  await tx.insert(outbox).values({
    type: write.fact.type,
    payload: write.fact,
    occurredAt: now,
    traceparent: write.traceparent ?? null,
  });
}

/** The Postgres-backed store: binds each function to the database. The only file in courses/ that knows about SQL. */
export function createCourseStore(deps: CourseStoreDeps): CourseStore & FindCoursesDeps {
  return {
    findCourse: (args) => findCourse(args, deps),
    findInstitution: (args) => findInstitution(args, deps),
    findClashes: (args) => findClashes(args, deps),
    findIdempotency: (args) => findIdempotency(args, deps),
    listCourses: (args) => listCourses(args, deps),
    writeCourse: (write) => writeCourse(write, deps),
  };
}
