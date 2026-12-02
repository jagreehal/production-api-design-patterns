/**
 * Formats something else reads after this process has gone: outbox rows (read by the relay,
 * possibly after a deploy) and course_history ops (read by the legacy history view). A change to
 * either fails here, in the pull request. Approved files live in __contracts__/; after an
 * intended change, run `AUTOTEL_CONTRACT_UPDATE=1 pnpm test:unit` and review the diff.
 */
import { approvedSnapshot, messageContract } from 'autotel-message-contract';
import { describe, it } from 'vitest';
import { historyOps } from './history.ts';
import { CourseSaved } from './save-course.ts';
import { Course } from './schema.ts';

const courseId = '00000000-0000-4000-8000-aaaaaaaaaaaa';
const institutionId = '00000000-0000-4000-8000-bbbbbbbbbbbb';

describe('course.saved outbox event', () => {
  it('serializes unchanged', () => {
    messageContract({ snapshot: 'course.saved.v1' })
      .given(
        CourseSaved.parse({
          type: 'course.saved',
          version: 1,
          courseId,
          institutionId,
          isNew: false,
        }),
      )
      .whenSerialized()
      .thenContractIsUnchanged();
  });

  it('is still read by today’s schema when an older writer stored it', async () => {
    await messageContract({ snapshot: 'course.saved.v1' })
      .given(approvedSnapshot())
      // A parse function, not the schema: the package's Standard Schema type lacks
      // `| undefined` on issue paths, which exactOptionalPropertyTypes rejects.
      .whenDeserializedAs((value) => CourseSaved.parse(value))
      .thenBackwardCompatible();
  });
});

describe('course_history ops, as the legacy history view reads them', () => {
  it('serialize unchanged for a typical edit', () => {
    const before = Course.parse({
      id: courseId,
      institutionId,
      title: 'Before',
      code: 'CS101',
      previousCodes: ['CS100'],
      assessments: [{ id: '00000000-0000-4000-8000-cccccccccccc', name: 'Exam', weight: 50 }],
      enrolledCount: 10,
    });

    const after = Course.parse({
      ...before,
      title: 'After',
      code: undefined,
      previousCodes: ['CS100', 'CS099'],
      assessments: [
        ...before.assessments,
        { id: '00000000-0000-4000-8000-dddddddddddd', name: 'Coursework', weight: 50 },
      ],
      enrolledCount: 11,
    });

    messageContract({ snapshot: 'course_history.ops' })
      .given(historyOps(before, after))
      .whenSerialized()
      .thenContractIsUnchanged();
  });
});
