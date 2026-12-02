/**
 * Global middleware, as autotel's TanStack Start example does it: every request and every server
 * function gets a span. The request span is the root of the trace, the server function is under
 * it, and the core's spans (saveCourse, SQL) under that: no HTTP hop to the API in between.
 */
import { createMiddleware, createStart } from '@tanstack/react-start';
import { createTracingServerHandler } from 'autotel-tanstack/middleware';
import { getRouter } from './router.tsx';

const requestTracing = createMiddleware().server(
  createTracingServerHandler({
    excludePaths: ['/health', '/ready'],
    // Names each request after its route (`GET /courses/$id`), not the URL: bounded span names.
    router: getRouter(),
  }),
);

// No captureArgs (off by default): a server function's arguments can carry a whole course.
const functionTracing = createMiddleware({ type: 'function' }).server(
  createTracingServerHandler({ type: 'function' }),
);

export const startInstance = createStart(() => ({
  requestMiddleware: [requestTracing],
  functionMiddleware: [functionTracing],
}));
