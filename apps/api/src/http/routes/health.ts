import type { Routing } from 'express-zod-api';
import { z } from 'zod';
import { ApiProblem } from '../errors.ts';
import { okFactory } from '../factories.ts';

export type HealthDeps = { isReady: () => Promise<boolean> };

/** Liveness and readiness for Kubernetes. No auth: the gateway never routes these. */
export function healthRoutes(deps: HealthDeps): Routing {
  const health = okFactory.build({
    method: 'get',
    tag: 'Health',
    operationId: 'getHealth',
    summary: 'Liveness: the process is up',
    description:
      'Answers 200 while the process can serve a request. It checks nothing else, so a database outage does not restart every pod. For the Kubernetes liveness probe; the gateway never routes it.',
    statusCode: [200, 500],
    output: z.object({ status: z.literal('ok') }).meta({ id: 'Health' }),
    handler: () => Promise.resolve({ status: 'ok' as const }),
  });

  const ready = okFactory.build({
    method: 'get',
    tag: 'Health',
    operationId: 'getReady',
    summary: 'Readiness: the database is connected',
    description:
      'Answers 200 when the database answers a query and the server is not draining; 503 otherwise, so Kubernetes stops sending traffic. For the readiness probe; the gateway never routes it.',
    statusCode: [200, 503],
    output: z.object({ status: z.literal('ready') }).meta({ id: 'Ready' }),
    handler: async () => {
      if (!(await deps.isReady())) {
        throw new ApiProblem({ status: 503, code: 'NOT_READY', message: 'Not ready' });
      }

      return { status: 'ready' as const };
    },
  });

  return { health, ready };
}
