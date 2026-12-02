/**
 * The outbox relay: reads facts saveCourse wrote in its transaction and hands each to a publisher.
 * Delivery is at least once: a crash between publish and mark publishes again, so consumers
 * must tolerate a repeat (course.saved carries courseId; re-reading the course is safe).
 */
import type { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ROOT_CONTEXT,
  SpanKind,
  context,
  createCounter,
  createHistogram,
  createObservableGauge,
  propagation,
  span,
} from 'autotel';

export type OutboxEvent = {
  id: string;
  type: string;
  payload: unknown;
  occurredAt: Date;
  traceparent?: string | undefined;
};

/** Where events go. Swap the adapter (EventEmitter today, Kafka later); the relay stays the same. */
export type EventPublisher = { publish: (event: OutboxEvent) => Promise<void> };

export type OutboxStore = {
  /** Leases up to `limit` unpublished events, oldest first, so no other relay takes them. */
  claim: (args: { limit: number; now: Date; leaseMs: number }) => Promise<Array<OutboxEvent>>;
  markPublished: (id: string, now: Date) => Promise<void>;
  /** Records a failed attempt. 'dead' once the event has used its last one. */
  markFailed: (id: string, error: string) => Promise<'retry' | 'dead'>;
  /** Unpublished events still to retry, and the age of the oldest. */
  backlog: (now: Date) => Promise<{ pending: number; oldestAgeMs: number }>;
};

// [alertable-signal] Outcome by a closed reason, how late events arrive, and how far behind
// the relay is. [silent-drop] An event that gives up after its last attempt counts as 'dead'.
const outcomes = createCounter('outbox.events', { description: 'Outbox events by outcome' });

const deliveryLag = createHistogram('outbox.delivery_lag', {
  description: 'From the save that wrote an event to its publish',
  unit: 'ms',
});

/**
 * Publishes one event in a PRODUCER span that continues the trace of the save that wrote it,
 * so a request, its transaction and its publish read as one trace. The event the publisher
 * receives carries the publish span's traceparent for consumers to continue.
 */
const publishOne = (event: OutboxEvent, publisher: EventPublisher) =>
  context.with(propagation.extract(ROOT_CONTEXT, { traceparent: event.traceparent ?? '' }), () =>
    span(
      {
        name: `outbox publish ${event.type}`,
        spanKind: SpanKind.PRODUCER,
        attributes: {
          'messaging.operation.type': 'publish',
          'messaging.destination.name': event.type,
          'messaging.message.id': event.id,
        },
      },
      async () => {
        const carrier: Record<string, string> = {};
        propagation.inject(context.active(), carrier);
        await publisher.publish({
          ...event,
          traceparent: carrier['traceparent'] ?? event.traceparent,
        });
      },
    ),
  );

export type RelayDeps = { store: OutboxStore; publisher: EventPublisher; now?: () => Date };

/** Publishes one batch. Returns how many went out and how many failed (they retry next batch). */
export async function relayOnce(
  { limit = 50, leaseMs = 30_000 }: { limit?: number; leaseMs?: number },
  { store, publisher, now = () => new Date() }: RelayDeps,
): Promise<{ published: number; failed: number }> {
  const events = await store.claim({ limit, now: now(), leaseMs });
  let published = 0;

  // In order, one at a time, so a consumer sees a course's saves in the order they happened.
  for (const event of events) {
    try {
      await publishOne(event, publisher);
      const publishedAt = now();
      await store.markPublished(event.id, publishedAt);
      published += 1;
      outcomes.add(1, { outcome: 'published', type: event.type });
      deliveryLag.record(publishedAt.getTime() - event.occurredAt.getTime(), { type: event.type });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const outcome = await store.markFailed(event.id, message);
      outcomes.add(1, { outcome: outcome === 'dead' ? 'dead' : 'failed', type: event.type });
    }
  }

  return { published, failed: events.length - published };
}

export type Relay = { stop: () => Promise<void> };

/**
 * Polls until stopped. `stop()` resolves after the batch in flight finishes, so shutdown never
 * abandons a half-published batch (its lease would expire and it would publish twice).
 * ponytail: polling; Postgres LISTEN/NOTIFY would cut latency, add it when a second matters.
 */
export function startRelay(
  { pollMs, ...batch }: { pollMs: number; limit?: number; leaseMs?: number },
  deps: RelayDeps & { onError?: (error: Error) => void },
): Relay {
  const controller = new AbortController();

  const loop = async () => {
    while (!controller.signal.aborted) {
      try {
        const { published } = await relayOnce(batch, deps);

        if (published > 0) {
          continue;
        }
      } catch (error) {
        deps.onError?.(error instanceof Error ? error : new Error(String(error)));
      }

      await sleep(pollMs, undefined, { signal: controller.signal }).catch(() => undefined);
    }
  };

  const running = loop();

  return {
    stop: async () => {
      controller.abort();
      await running;
    },
  };
}

/**
 * [alertable-signal] The backlog as gauges, read when metrics are collected. Registered whether
 * or not a relay runs: with OUTBOX_PUBLISHER=none the backlog grows, and that should show.
 */
export function observeBacklog(store: Pick<OutboxStore, 'backlog'>): void {
  const pending = createObservableGauge('outbox.pending', {
    description: 'Unpublished outbox events still to retry',
  });

  const oldest = createObservableGauge('outbox.oldest_age', {
    description: 'Age of the oldest unpublished outbox event',
    unit: 'ms',
  });

  pending.addCallback(async (result) => {
    result.observe((await store.backlog(new Date())).pending);
  });
  oldest.addCallback(async (result) => {
    result.observe((await store.backlog(new Date())).oldestAgeMs);
  });
}

/**
 * The in-process adapter: emits each event under its type. Only listeners in this process hear
 * it, so OUTBOX_PUBLISHER stays 'none' in production until a broker adapter exists; otherwise
 * events would be marked published with nobody listening.
 */
export function emitterPublisher(emitter: EventEmitter): EventPublisher {
  return {
    publish: (event) => {
      // emit() runs listeners synchronously; one that throws fails the publish, and it retries.
      emitter.emit(event.type, event);

      return Promise.resolve();
    },
  };
}
