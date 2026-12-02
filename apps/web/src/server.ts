/**
 * The server entry: runs once, on the server only, before any request. Telemetry starts here so
 * the request and server-function spans (src/start.ts) and the core's spans all export as
 * service.name catalogue-web. src/start.ts cannot do it: it is bundled for the browser too.
 */
import { initTelemetry } from '@catalogue/core/telemetry';
import handler, { createServerEntry } from '@tanstack/react-start/server-entry';

initTelemetry({ service: 'catalogue-web' });

export default createServerEntry({ fetch: (request) => handler.fetch(request) });
