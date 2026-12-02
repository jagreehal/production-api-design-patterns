/**
 * Every environment variable the API reads: the core's (database, token keys) and its own. src/config.ts resolves it at startup;
 * `pnpm env:describe` and `pnpm env:check` read it without reading any value.
 *
 * Secrets marked here (secret()) are masked in node-env-resolver's debug views
 * and checks. In production, give them as references, `JWT_SECRET=aws-sm://course-catalogue-api/jwt-secret`,
 * so the value lives in AWS Secrets Manager and never in the deployment's environment.
 */
import { schema as coreSchema } from '@catalogue/core';
import { enumOf, number, secret, string, url, withMeta } from 'node-env-resolver/validators';

/** The server's own settings. */
export const serverSchema = {
  PORT: withMeta(number({ default: 3001, min: 0, max: 65_535 }), {
    description: '0 picks a free port (the smoke test uses it); port() would refuse 0.',
  }),
  SHUTDOWN_DRAIN_MS: withMeta(number({ default: 5000, min: 0 }), {
    description: 'How long /ready answers 503 after SIGTERM before the server stops accepting.',
  }),
  OUTBOX_PUBLISHER: withMeta(enumOf(['none', 'emitter'] as const, { default: 'none' }), {
    description:
      "Where outbox events go. 'none' keeps them in the outbox table until a broker adapter exists.",
  }),
  OUTBOX_POLL_MS: number({ default: 1000, min: 1 }),
  LOG_LEVEL: withMeta(enumOf(['error', 'warn', 'info', 'debug'] as const, { default: 'info' }), {
    example: 'info',
  }),
  // Read by src/instrumentation.ts, which runs before config resolves: plain values, not references.
  TRUST_INCOMING_TRACE: withMeta(enumOf(['true', 'false'] as const, { default: 'false' }), {
    description:
      "true only behind a gateway that sets traceparent itself (gateway/kong.yml does). Otherwise a caller's traceparent is ignored, so no caller picks the trace its request lands in.",
    example: 'false',
  }),
  OTEL_SERVICE_NAME: string({ default: 'catalogue-api' }),
  ENVIRONMENT: withMeta(string({ optional: true }), {
    description: 'deployment.environment on telemetry. Defaults to NODE_ENV.',
    example: '',
  }),
  OTEL_EXPORTER_OTLP_ENDPOINT: withMeta(url({ optional: true }), {
    description:
      'Any OTLP backend, base URL (no /v1/traces). Unset with no DD_API_KEY: autotel-devtools on :4318.',
    example: '',
  }),
  DD_API_KEY: withMeta(secret({ optional: true }), {
    description:
      'Sends telemetry to Datadog EU. A plain value: instrumentation reads it before references resolve.',
    example: '',
  }),
};

/** Everything, for `pnpm env:describe` and .env.example. */
export const schema = { ...coreSchema, ...serverSchema };
