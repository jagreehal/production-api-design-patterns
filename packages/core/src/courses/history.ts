import jsonpatch from 'fast-json-patch';
import { z } from 'zod';
import type { Course } from './schema.ts';

/** One op in a `course_history` row: a JSON Patch op plus the value it replaced. */
export type HistoryOp = { op: string; path: string; value?: unknown; originalValue?: unknown };

/** Counters the legacy app maintains on its own; legacy history skips them too. */
const EXCLUDED_PATHS = ['/enrolledCount', '/waitlistCount'];

const JsonDocument = z.record(z.string(), z.json());

type JsonDocument = z.infer<typeof JsonDocument>;

/**
 * The document as legacy history sees it: no id, no timestamps, JSON values only.
 * Legacy diffs `JSON.parse(JSON.stringify(doc))`, which drops `undefined` and turns Dates into
 * strings; `structuredClone` keeps both, so it would record different ops.
 */
const snapshot = (course: Course | undefined): JsonDocument => {
  if (course === undefined) {
    return {};
  }

  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = course;

  // oxlint-disable-next-line unicorn/prefer-structured-clone -- see the comment above
  return JsonDocument.parse(JSON.parse(JSON.stringify(rest)));
};

/** Legacy reads the replaced value with `_.get`, which answers undefined for a missing path. */
const originalValueAt = (document: JsonDocument, pointer: string) => {
  try {
    return z.json().optional().parse(jsonpatch.getValueByPointer(document, pointer));
  } catch {
    return undefined;
  }
};

/**
 * The ops the legacy history plugin would store for this change (with original values).
 * Empty when nothing changed, and then no patch is written.
 */
export function historyOps(before: Course | undefined, after: Course): Array<HistoryOp> {
  const original = snapshot(before);

  return jsonpatch
    .compare(original, snapshot(after))
    .filter((op) => !EXCLUDED_PATHS.some((path) => op.path.startsWith(path)))
    .map((op) => ({ ...op, originalValue: originalValueAt(original, op.path) }));
}
