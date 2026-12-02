import { createHash, randomUUID } from 'node:crypto';
import { err, ok, run } from 'awaitly';
import { createCounter } from 'autotel';
import type { AsyncResult, Result } from 'awaitly';
import { z } from 'zod';
import { catalogueAccess } from './access.ts';
import type { CatalogueUser } from './access.ts';
import {
  InstitutionMismatch,
  InstitutionNotFound,
  IdempotencyKeyInUse,
  IdempotencyKeyReused,
  CourseChanged,
  CourseForbidden,
  CourseNotFound,
  CourseRejected,
} from './errors.ts';
import type { DbError, SaveCourseError } from './errors.ts';
import { getCourse } from './get-course.ts';
import { historyOps } from './history.ts';
import type { HistoryOp } from './history.ts';
import {
  derive,
  hardViolations,
  merge,
  normalise,
  softValidation,
  withInstitutionDefaults,
} from './rules.ts';
import { Uuid } from './schema.ts';
import type { Clashes, Institution, Course, CourseInput } from './schema.ts';

/**
 * A fact for the outbox: something that happened, for workers to act on after the response.
 * Rows outlive deploys, so a reader must still accept what an older writer stored:
 * message-contracts.test.ts pins the shape.
 */
export const CourseSaved = z.object({
  type: z.literal('course.saved'),
  version: z.literal(1),
  courseId: z.string(),
  institutionId: z.string(),
  isNew: z.boolean(),
});

export type CourseSaved = z.infer<typeof CourseSaved>;

/** Everything one save persists, in one transaction. */
export type CourseWrite = {
  course: Course;
  isNew: boolean;
  history: { ops: Array<HistoryOp>; author: string };
  fact: CourseSaved;
  now: Date;
  traceparent?: string | undefined;
  /** The version this save read. The store writes only if the course still has it. */
  expectedVersion?: string | undefined;
  /** Recorded with the write, so a retry of the same request finds it. */
  idempotency?: { key: string; fingerprint: string } | undefined;
};

/**
 * 'stale': the course changed since it was read. 'duplicate-key': the idempotency key is taken.
 * 'conflict': a unique index refused the write, because another save took the code meanwhile.
 */
export type WriteOutcome = 'written' | 'stale' | 'duplicate-key' | 'conflict';

export type IdempotencyRecord = { fingerprint: string; courseId: Uuid };

// The persistence a save needs, one function each, so every caller declares only what it uses.
// A database failure comes back as DbError; the store does not throw.
export type FindCourse = (args: { courseId: Uuid }) => AsyncResult<Course | undefined, DbError>;

export type FindInstitution = (args: {
  institutionId: Uuid;
}) => AsyncResult<Institution | undefined, DbError>;

export type FindClashes = (args: { course: Course }) => AsyncResult<Clashes, DbError>;

/** A key older than a day at `now` is no longer held, as if it were never sent. */
export type FindIdempotency = (args: {
  key: string;
  now: Date;
}) => AsyncResult<IdempotencyRecord | undefined, DbError>;

export type WriteCourse = (args: CourseWrite) => AsyncResult<WriteOutcome, DbError>;

export type SaveCourseArgs = {
  courseId: Uuid;
  input: CourseInput;
  user: CatalogueUser;
  /**
   * `create` makes a new course. `replace` (PUT) and `update` (PATCH) need the course to exist;
   * both save a full input, so they differ only in how they are counted and reported.
   */
  mode: 'create' | 'replace' | 'update';
  /** The version the caller last read (HTTP If-Match). A different stored version fails the save. */
  ifVersion?: string;
  /** A caller's retry token. The same key and input returns the first save's course. */
  idempotencyKey?: string;
  now?: Date;
  traceparent?: string;
};

export type SaveCourseDeps = {
  findCourse: FindCourse;
  findInstitution: FindInstitution;
  findClashes: FindClashes;
  findIdempotency: FindIdempotency;
  writeCourse: WriteCourse;
};

/** Everything the Postgres store binds (createCourseStore): what saveCourse, updateCourse and getCourse need. */
export type CourseStore = SaveCourseDeps;

export type SaveCourseResult = { course: Course; isNew: boolean; replayed?: boolean };

/**
 * A course's version: its updatedAt in milliseconds. Legacy saves move updatedAt too, so a
 * legacy edit also makes a stale copy fail. '0' for documents that never had one.
 */
export const courseVersion = (course: Course): string =>
  course['updatedAt'] instanceof Date ? String(course['updatedAt'].getTime()) : '0';

const fingerprintOf = (input: CourseInput): string =>
  createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** Keys belong to the user who sent them, so two users can never collide. */
const scopedKey = (args: SaveCourseArgs): string | undefined =>
  args.idempotencyKey === undefined ? undefined : `${args.user.id}:${args.idempotencyKey}`;

async function findReplay(
  args: SaveCourseArgs,
  deps: Pick<SaveCourseDeps, 'findIdempotency' | 'findCourse'>,
): AsyncResult<SaveCourseResult | undefined, IdempotencyKeyReused | CourseNotFound | DbError> {
  const key = scopedKey(args);

  if (key === undefined) {
    return ok(undefined);
  }

  const prior = await deps.findIdempotency({ key, now: args.now ?? new Date() });

  if (!prior.ok) {
    return prior;
  }

  if (prior.value === undefined) {
    return ok(undefined);
  }

  if (prior.value.fingerprint !== fingerprintOf(args.input)) {
    return err(new IdempotencyKeyReused({ key: args.idempotencyKey ?? '' }));
  }

  const course = await getCourse({ courseId: prior.value.courseId, user: args.user }, deps);

  return course.ok ? ok({ course: course.value, isNew: true, replayed: true }) : course;
}

type Context = { existing: Course | undefined; institution: Institution };

/**
 * A row keeps its id when the caller sent back one this course has; any other row gets a new
 * one, so a caller can neither forget an id into a history change nor borrow another course's.
 */
const newId = (): Uuid => Uuid.parse(randomUUID());

const withAssessmentIds = (course: Course, existing: Course | undefined): Course => {
  const known = new Set(existing?.assessments.map((a) => a.id));

  return {
    ...course,
    assessments: course.assessments.map((assessment) => ({
      ...assessment,
      id: assessment.id !== undefined && known.has(assessment.id) ? assessment.id : newId(),
    })),
  };
};

/** Checked before the institution lookup's answer, so a 403 never says whether an institution exists. */
const refuseNew = (args: SaveCourseArgs): CourseNotFound | CourseForbidden | undefined => {
  if (args.mode !== 'create') {
    return new CourseNotFound({ courseId: args.courseId });
  }

  return catalogueAccess(args.user, args.input.institutionId) === 'write'
    ? undefined
    : new CourseForbidden({ institutionId: args.input.institutionId });
};

const refuseExisting = (
  args: SaveCourseArgs,
  existing: Course,
): CourseNotFound | InstitutionMismatch | CourseForbidden | CourseChanged | undefined => {
  const access = catalogueAccess(args.user, existing.institutionId);

  // A course the caller cannot see answers like a missing one, so ids cannot be probed.
  if (access === 'none') {
    return new CourseNotFound({ courseId: args.courseId });
  }

  if (existing.institutionId !== args.input.institutionId) {
    return new InstitutionMismatch({
      courseId: args.courseId,
      institutionId: args.input.institutionId,
    });
  }

  if (access !== 'write') {
    return new CourseForbidden({ institutionId: existing.institutionId });
  }

  if (args.ifVersion !== undefined && courseVersion(existing) !== args.ifVersion) {
    return new CourseChanged({ courseId: args.courseId, version: args.ifVersion });
  }

  return undefined;
};

async function loadContext(
  args: SaveCourseArgs,
  deps: Pick<SaveCourseDeps, 'findCourse' | 'findInstitution'>,
): AsyncResult<
  Context,
  | CourseNotFound
  | InstitutionNotFound
  | InstitutionMismatch
  | CourseForbidden
  | CourseChanged
  | DbError
> {
  const [existing, institution] = await Promise.all([
    deps.findCourse({ courseId: args.courseId }),
    deps.findInstitution({ institutionId: args.input.institutionId }),
  ]);

  if (!existing.ok) {
    return existing;
  }

  if (!institution.ok) {
    return institution;
  }

  const refused = existing.value ? refuseExisting(args, existing.value) : refuseNew(args);

  if (refused) {
    return err(refused);
  }

  if (!institution.value) {
    return err(new InstitutionNotFound({ institutionId: args.input.institutionId }));
  }

  return ok({ existing: existing.value, institution: institution.value });
}

async function checkHardRules(
  args: { course: Course; institution: Institution },
  deps: Pick<SaveCourseDeps, 'findClashes'>,
): AsyncResult<Course, CourseRejected | DbError> {
  const clashes = await deps.findClashes({ course: args.course });

  if (!clashes.ok) {
    return clashes;
  }

  const violations = hardViolations(args.course, args.institution, clashes.value);

  return violations.length > 0 ? err(new CourseRejected({ violations })) : ok(args.course);
}

async function persist(
  write: CourseWrite,
  deps: Pick<SaveCourseDeps, 'writeCourse'>,
): AsyncResult<void, CourseChanged | IdempotencyKeyInUse | CourseRejected | DbError> {
  const outcome = await deps.writeCourse(write);

  if (!outcome.ok) {
    return outcome;
  }

  if (outcome.value === 'stale') {
    return err(
      new CourseChanged({ courseId: write.course.id, version: write.expectedVersion ?? '0' }),
    );
  }

  // The rules passed, then a concurrent save took the identifier: the database is the backstop.
  if (outcome.value === 'conflict') {
    return err(
      new CourseRejected({
        violations: [
          {
            code: 'DUPLICATE_CODE',
            message: 'Another course took this code while this one saved. Read it again and retry.',
          },
        ],
      }),
    );
  }

  if (outcome.value === 'duplicate-key') {
    return err(new IdempotencyKeyInUse({ key: write.idempotency?.key ?? '' }));
  }

  return ok(undefined);
}

/** A successful save, as one bounded word for spans and metrics. */
export const savedOutcome = ({
  isNew,
  replayed,
  mode,
}: {
  isNew: boolean;
  replayed: boolean;
  mode: SaveCourseArgs['mode'];
}): 'created' | 'replaced' | 'updated' | 'replayed' => {
  if (replayed) {
    return 'replayed';
  }

  if (isNew) {
    return 'created';
  }

  return mode === 'update' ? 'updated' : 'replaced';
};

/**
 * [alertable-signal] Every save by outcome: created, replaced, updated, replayed, or the error's type
 * (CourseRejected, CourseChanged, UnexpectedError...). A closed set, so it is safe as a label.
 */
const saves = createCounter('courses.saves', {
  description: 'Course saves by outcome',
});

/**
 * Create, replace or update a course. Replaces the legacy app's pre/post save hooks:
 * every rule runs before anything is written, and the course, its history patch and the
 * `course.saved` fact are written together or not at all.
 */
export async function saveCourse(
  args: SaveCourseArgs,
  deps: SaveCourseDeps,
): Promise<Result<SaveCourseResult, SaveCourseError>> {
  const now = args.now ?? new Date();

  const result = await run(
    {
      findReplay: (a: SaveCourseArgs) => findReplay(a, deps),
      loadContext: (a: SaveCourseArgs) => loadContext(a, deps),
      checkHardRules: (a: { course: Course; institution: Institution }) => checkHardRules(a, deps),
      persist: (write: CourseWrite) => persist(write, deps),
    },
    async (s): Promise<SaveCourseResult> => {
      const replay = await s.findReplay(args);

      if (replay) {
        return replay;
      }

      const { existing, institution } = await s.loadContext(args);
      const isNew = existing === undefined;

      const merged = withAssessmentIds(merge(args.input, existing, args.courseId), existing);
      // Legacy checks the soft rules on the raw identifiers, before normalising them.
      const validationErrors = softValidation(merged, institution);

      const course: Course = {
        ...derive(normalise(withInstitutionDefaults(merged, institution, isNew))),
        validationErrors,
        valid: validationErrors.length === 0,
        createdBy: existing?.createdBy ?? args.user.id,
        lastModifiedBy: args.user.id,
        // The store stamps a create, and a legacy course that never had one; return what it writes.
        createdAt: merged['createdAt'] instanceof Date ? merged['createdAt'] : now,
        updatedAt: now,
      };

      const key = scopedKey(args);

      await s.checkHardRules({ course, institution });
      await s.persist({
        course,
        isNew,
        history: { ops: historyOps(existing, course), author: args.user.id },
        fact: {
          type: 'course.saved',
          version: 1,
          courseId: course.id,
          institutionId: course.institutionId,
          isNew,
        },
        now,
        traceparent: args.traceparent,
        expectedVersion: existing === undefined ? undefined : courseVersion(existing),
        idempotency:
          key === undefined ? undefined : { key, fingerprint: fingerprintOf(args.input) },
      });

      return { course, isNew };
    },
    // Names the run's span; unnamed, awaitly calls it 'run' and warns.
    { workflowName: 'saveCourse' },
  );

  saves.add(1, {
    outcome: result.ok
      ? savedOutcome({
          isNew: result.value.isNew,
          replayed: result.value.replayed ?? false,
          mode: args.mode,
        })
      : result.error.type,
    mode: args.mode,
  });

  return result;
}
