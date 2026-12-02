import type { Uuid } from '@catalogue/core';
import type { Authenticate } from '../factories.ts';

/** What every domain's routes may use, whatever the domain. */
export type SharedDeps = {
  authenticate: Authenticate;
  /** A new row id (a UUID). Injected so tests can name the id. */
  newId: () => Uuid;
  /** The W3C traceparent of the current request, stored with outbox facts. */
  traceparent: () => string | undefined;
};
