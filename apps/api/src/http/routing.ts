import type { Routing } from 'express-zod-api';
import { healthRoutes } from './routes/health.ts';
import type { HealthDeps } from './routes/health.ts';
import type { SharedDeps } from './routes/shared.ts';
import { courseRoutes } from './routes/courses.ts';
import type { CourseDeps } from './routes/courses.ts';

/** What each domain's routes ask for, merged: every field is one function, never a service group. */
export type RoutingDeps = SharedDeps & HealthDeps & CourseDeps;

/**
 * Every route, by path. A new domain is a file in routes/ exporting `<domain>Routes(deps)` and its
 * `<Domain>Deps`, one `&` in RoutingDeps and one line here.
 */
export function createRouting(deps: RoutingDeps): Routing {
  return {
    ...healthRoutes(deps),
    v1: {
      courses: courseRoutes(deps),
    },
  };
}
