/**
 * Composition root: the only file that knows every concrete dependency.
 * Start with `pnpm start` (loads src/instrumentation.ts first), or `pnpm dev` on a laptop.
 */
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import {
  createOutboxStore,
  emitterPublisher,
  Uuid,
  observeBacklog,
  openCore,
  startRelay,
} from '@catalogue/core';
import type { EventPublisher } from '@catalogue/core';
import { createTerminus } from '@godaddy/terminus';
import { injectTraceContext } from 'autotel/http';
import { z } from 'zod';
import { shutdown as flushTelemetry } from 'autotel';
import { loadConfig } from './config.ts';
import type { Config } from './config.ts';
import { createApp } from './http/app.ts';
import { fromHeaders } from './http/auth.ts';
import { logger } from './logger.ts';

const config = await loadConfig(process.env);

// The same core the CLI and the web app open; this file only adds HTTP and the outbox relay.
const core = await openCore(config);
const { db } = core;

/** In-process subscribers attach here (OUTBOX_PUBLISHER=emitter). A broker adapter replaces it. */
export const events = new EventEmitter();

/**
 * The outbox adapter, chosen here and nowhere else: the relay only knows EventPublisher.
 * To add Kafka: write an adapter exporting kafkaPublisher(producer): EventPublisher
 * (publish = producer.send to a topic named after event.type, the traceparent as a header),
 * add 'kafka' to OUTBOX_PUBLISHER in config.ts, and add its case below. TypeScript then
 * refuses to compile until every publisher has a case.
 */
const publisherFor = (name: Config['outbox']['publisher']): EventPublisher | undefined => {
  switch (name) {
    case 'emitter':
      return emitterPublisher(events);
    case 'none':
      return undefined;
  }
};

let draining = false;

const app = createApp({
  saveCourse: core.courses.save,
  updateCourse: core.courses.update,
  getCourse: core.courses.get,
  findCourses: core.courses.find,
  authenticate: fromHeaders(core.signIn),
  newId: () => Uuid.parse(randomUUID()),
  traceparent: () => injectTraceContext()['traceparent'],
  isReady: async () => !draining && (await core.ping()),
});

const outboxStore = createOutboxStore({ db });
const publisher = publisherFor(config.outbox.publisher);

observeBacklog(outboxStore);

const relay =
  publisher === undefined
    ? undefined
    : startRelay(
        { pollMs: config.outbox.pollMs },
        {
          store: outboxStore,
          publisher,
          onError: (error) => logger.error('outbox relay failed', { error: error.message }),
        },
      );

const server = app.listen(config.port, () => {
  const { port: listening } = z.object({ port: z.number() }).parse(server.address());

  // The smoke test reads this line from stdout; the log line is for everyone else.
  process.stdout.write(`course-catalogue-api listening on :${listening}\n`);
  logger.info('course-catalogue-api listening', {
    port: listening,
    outboxPublisher: config.outbox.publisher,
    tokenIssuers: [
      ...(config.tokenKeys.identityProvider ? ['idp'] : []),
      ...(config.tokenKeys.secret === undefined ? [] : ['legacy']),
    ],
  });
});

// Longer than Kong's upstream keep-alive (60s), so Node never closes a socket Kong is about to
// reuse; the reverse shows up as intermittent 502s under load.
server.keepAliveTimeout = 65_000;

server.headersTimeout = 66_000;

/**
 * Graceful shutdown on SIGTERM and SIGINT, by @godaddy/terminus:
 * 1. /ready answers 503 for SHUTDOWN_DRAIN_MS, so Kong and Kubernetes stop sending requests.
 * 2. The server stops accepting; requests in flight get 10s, then their sockets close.
 * 3. The relay finishes its batch and the database pool closes, then telemetry flushes.
 * Kubernetes' terminationGracePeriodSeconds (30s by default) is the hard deadline.
 */
createTerminus(server, {
  signals: ['SIGTERM', 'SIGINT'],
  useExit0: true,
  timeout: 10_000,
  beforeShutdown: async () => {
    draining = true;
    await sleep(config.shutdownDrainMs);
  },
  onSignal: async () => {
    await relay?.stop();
    await core.close();
  },
  onShutdown: async () => {
    logger.info('course-catalogue-api stopped');
    // [safe-telemetry] Last, so the spans and logs of the drain itself are sent. A collector
    // that is down loses this batch; it must not turn a clean stop into a failed one.
    await flushTelemetry().catch((error: unknown) => {
      process.stderr.write(`course-catalogue-api: telemetry flush failed: ${String(error)}\n`);
    });
    process.stdout.write('course-catalogue-api stopped\n');
  },
  logger: (message, error) => {
    logger.error(message, { error: error.message });
  },
});
