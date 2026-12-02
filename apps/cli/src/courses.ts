/** `catalogue courses ...`: argv mapped onto `core.courses`, and the core's answer back. */
import { readFileSync } from 'node:fs';
import { Uuid, CourseInput, courseVersion, warningsOf } from '@catalogue/core';
import type { Course } from '@catalogue/core';
import { injectTraceContext } from 'autotel/http';
import { UsageError } from './command.ts';
import type { Domain } from './command.ts';

/** The course as the core returns it, plus the version to send back as --if-match. */
const view = (course: Course) => ({ course, version: courseVersion(course) });

/** Partial course fields: the core's own input schema, every field optional. */
const CourseChanges = CourseInput.partial();

const courseIdOf = (raw: string | undefined): Uuid => {
  const id = Uuid.safeParse(raw);

  if (!id.success) {
    throw new UsageError(`not a course id: ${String(raw)}`);
  }

  return id.data;
};

export const courses: Domain = {
  usage: `catalogue courses get <id>
       catalogue courses update <id> --if-match <version> [-f changes.json]   (changes on stdin without -f)`,

  commands: {
    async get({ core, user, args: [id] }) {
      const courseId = courseIdOf(id);
      const result = await core.courses.get({ courseId, user });

      // Missing and not-yours answer alike (CourseNotFound), as in the API, so ids cannot be probed.
      return result.ok
        ? { refused: false, json: view(result.value) }
        : { refused: true, json: { error: result.error.toJSON() } };
    },

    async update({ core, user, args: [id], options }) {
      const courseId = courseIdOf(id);
      const ifVersion = options['if-match'];

      if (ifVersion === undefined) {
        throw new UsageError('update needs --if-match <version> (from get)');
      }

      const json: unknown = JSON.parse(readFileSync(options.file ?? 0, 'utf8'));
      const traceparent = injectTraceContext()['traceparent'];

      const result = await core.courses.update({
        courseId,
        changes: CourseChanges.parse(json),
        user,
        ifVersion,
        ...(traceparent !== undefined && { traceparent }),
      });

      return result.ok
        ? {
            refused: false,
            json: {
              ...view(result.value.course),
              warnings: warningsOf(result.value.course.validationErrors),
            },
          }
        : { refused: true, json: { error: result.error.toJSON() } };
    },
  },
};
