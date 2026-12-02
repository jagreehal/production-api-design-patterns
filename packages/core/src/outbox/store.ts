import { and, asc, count, eq, isNull, lt, min, or, sql } from 'drizzle-orm';
import type { Db } from '../db/connection.ts';
import { outbox } from '../db/schema.ts';
import type { OutboxEvent, OutboxStore } from './relay.ts';

/** After this many failed publishes an event stops retrying; find them with attempts >= 10. */
export const MAX_ATTEMPTS = 10;

const pending = and(isNull(outbox.publishedAt), lt(outbox.attempts, MAX_ATTEMPTS));

const toEvent = (row: typeof outbox.$inferSelect): OutboxEvent => ({
  id: row.id,
  type: row.type,
  payload: row.payload,
  occurredAt: row.occurredAt,
  traceparent: row.traceparent ?? undefined,
});

/** The Postgres-backed OutboxStore over the `outbox` table saveCourse writes. */
export function createOutboxStore({ db }: { db: Db }): OutboxStore {
  return {
    async claim({ limit, now, leaseMs }) {
      // SKIP LOCKED: two relays claiming at once take different rows, and neither waits.
      const claimable = db
        .select({ id: outbox.id })
        .from(outbox)
        .where(and(pending, or(isNull(outbox.lockedUntil), lt(outbox.lockedUntil, now))))
        .orderBy(asc(outbox.occurredAt))
        .limit(limit)
        .for('update', { skipLocked: true });

      const rows = await db
        .update(outbox)
        .set({ lockedUntil: new Date(now.getTime() + leaseMs) })
        .where(sql`${outbox.id} in ${claimable}`)
        .returning();

      return rows
        .toSorted((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
        .map((row) => toEvent(row));
    },

    async markPublished(id, now) {
      await db.update(outbox).set({ publishedAt: now, lockedUntil: null }).where(eq(outbox.id, id));
    },

    async markFailed(id, error) {
      const [row] = await db
        .update(outbox)
        .set({
          attempts: sql`${outbox.attempts} + 1`,
          lockedUntil: null,
          lastError: error.slice(0, 1000),
        })
        .where(eq(outbox.id, id))
        .returning({ attempts: outbox.attempts });

      return (row?.attempts ?? MAX_ATTEMPTS) >= MAX_ATTEMPTS ? 'dead' : 'retry';
    },

    async backlog(now) {
      const [row] = await db
        .select({ pending: count(), oldest: min(outbox.occurredAt) })
        .from(outbox)
        .where(pending);

      return {
        pending: row?.pending ?? 0,
        oldestAgeMs: row?.oldest ? now.getTime() - new Date(row.oldest).getTime() : 0,
      };
    },
  };
}
