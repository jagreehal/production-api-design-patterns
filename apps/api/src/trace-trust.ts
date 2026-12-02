import type { IncomingMessage } from 'node:http';

/**
 * Whether the request's own trace headers may parent its span. Only a gateway that sets them
 * itself (gateway/kong.yml drops the client's and starts a trace) makes them trustworthy: without
 * one, any caller picks the trace its requests land in, and can hide a request inside another's.
 * Read from the environment because instrumentation runs before config resolves.
 */
export const trustsIncomingTrace = (env: Record<string, string | undefined>): boolean =>
  env['TRUST_INCOMING_TRACE'] === 'true';

/**
 * The HTTP instrumentation's startIncomingSpanHook, which it calls before it reads the trace
 * headers: drops them, so the request starts a trace of its own. Returns no span attributes.
 */
export function dropIncomingTrace(request: IncomingMessage): Record<string, never> {
  // The W3C headers that would make a caller's trace this request's parent.
  delete request.headers.traceparent;
  delete request.headers.tracestate;
  delete request.headers.baggage;

  return {};
}
