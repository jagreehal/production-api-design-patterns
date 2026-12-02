/**
 * Telemetry for the HTTP API. Loaded before the app with `node --import ./src/instrumentation.ts`,
 * so Winston and http are patched before anything imports them.
 *
 * The setup (exporter, redaction, sampling, SQL) is the core's, shared with the CLI and the web
 * app. What makes these traces the API's is `service: 'catalogue-api'`: the HTTP server span is the
 * root, and the core's spans (saveCourse, SQL) hang under it.
 */
import 'autotel/register';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { WinstonInstrumentation } from '@opentelemetry/instrumentation-winston';
import { initTelemetry } from '@catalogue/core/telemetry';
import { setHttpServerRoute } from 'autotel';
import { subscribeTracingChannel } from 'autotel/diagnostics';
import { dropIncomingTrace, trustsIncomingTrace } from './trace-trust.ts';

initTelemetry({
  service: 'catalogue-api',
  instrumentations: [
    // [trust-boundary] A caller's traceparent is ignored unless a trusted gateway sets it.
    new HttpInstrumentation(
      trustsIncomingTrace(process.env) ? {} : { startIncomingSpanHook: dropIncomingTrace },
    ),
    // Every Winston record gets trace_id and span_id, and goes to the OTel Logs API too.
    new WinstonInstrumentation(),
  ],
  // [telemetry-config] Probes are not requests: Kubernetes calls them every few seconds.
  ignoreRoutes: ['/health', '/ready'],
});

/**
 * [bounded-attributes] Hand the matched route (`/v1/courses/:id`) to the HTTP server span, which
 * records `http.route` (on the span and its duration metric) and is named `GET /v1/courses/:id`,
 * Datadog's resource name. Express 5's router (router >= 2.3.0) publishes every
 * middleware and handler on this channel (autotel's subscriber is a thin wrapper over
 * node:diagnostics_channel), so nothing patches Express and load order does not matter.
 * ponytail: no span per handler; express-zod-api's handlers are anonymous, so they would all be
 * named `<anonymous>`. Add them when a handler is worth timing on its own.
 */
subscribeTracingChannel<{ req: { baseUrl: string }; route: string }>('express.router.request', {
  start: ({ req, route }) => {
    // Middleware mounted with app.use() reports '/'; the API serves nothing at '/'.
    if (route === '/') {
      return;
    }

    setHttpServerRoute(req.baseUrl + route);
  },
});
