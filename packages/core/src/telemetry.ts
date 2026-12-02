/**
 * `@catalogue/core/telemetry`: the one OpenTelemetry setup every app shares. An APP calls
 * `initTelemetry({ service })` once, first thing; the core's main entry never does. That split is
 * what tells callers apart: the app owns the provider and starts every trace (an HTTP request, a
 * CLI command, a server function) under its own `service.name`, and the core's spans (saveCourse,
 * SQL) only ever join the active trace as children. Filter on the root span's service to see
 * who called.
 *
 * Built to autotel's production-observability standard (ids in brackets): logs with trace ids,
 * errors recorded on spans, the Datadog preset from autotel-backends.
 */
import { REDACTOR_PRESETS, init, isInitialized } from 'autotel';
import type { AttributeRedactorConfig, AutotelConfig } from 'autotel';
import { createDatadogConfig } from 'autotel-backends/datadog';

/** Empty means unset, as in a .env copied from .env.example (`ENVIRONMENT=`). */
const env = (name: string): string | undefined => {
  const value = process.env[name];

  return value === '' ? undefined : value;
};

export type TelemetryOptions = {
  /** service.name on every span this process starts: catalogue-api, catalogue-cli, catalogue-web. */
  service: string;
  /** The app's own instrumentations (http, winston...). */
  instrumentations?: AutotelConfig['instrumentations'];
  /** Routes that are not requests worth tracing (probes). */
  ignoreRoutes?: Array<string>;
  /** Install crash/signal flush handlers. Off for a CLI, which flushes itself and exits. */
  fatalErrors?: boolean;
};

/**
 * Where spans go: Datadog EU with DD_API_KEY; else any OTLP backend (a collector, Grafana, a
 * test's receiver; autotel reads the endpoint's headers and protocol from the standard
 * OTEL_EXPORTER_OTLP_* variables); else autotel-devtools on :4318.
 */
function exporter(service: string, environment: string): Partial<AutotelConfig> {
  const ddApiKey = env('DD_API_KEY');
  const otlpEndpoint = env('OTEL_EXPORTER_OTLP_ENDPOINT');

  if (ddApiKey !== undefined) {
    return createDatadogConfig({
      apiKey: ddApiKey,
      site: 'datadoghq.eu',
      service,
      environment,
      enableLogs: true,
    });
  }

  return otlpEndpoint === undefined ? { devtools: { port: 4318 } } : { endpoint: otlpEndpoint };
}

/**
 * [no-sensitive-data] What every span, span event (exception.message, exception.stacktrace) and
 * exported log goes through. Exported so an app can redact text it writes elsewhere (stdout) the
 * same way. The default preset misses names; our spans carry them. Postgres quotes the offending
 * values in error text, which no generic value pattern recognises.
 */
export const ATTRIBUTE_REDACTOR = {
  ...REDACTOR_PRESETS.default,
  keyPatterns: [...REDACTOR_PRESETS.default.keyPatterns, /^user\.\w*name$/i, /authorization/i],
  valuePatterns: [
    ...REDACTOR_PRESETS.default.valuePatterns,
    // Key (institution_id, code)=(..., CS101) already exists.
    { name: 'pgKeyDetail', pattern: /\)=\([^)]*\)/g, replacement: ')=([REDACTED])' },
    // invalid input syntax for type uuid: "..."
    { name: 'pgInputValue', pattern: /(for type \w+): "[^"]*"/g, replacement: '$1: "[REDACTED]"' },
  ],
} satisfies AttributeRedactorConfig;

export function initTelemetry(options: TelemetryOptions): void {
  // Once per process: a dev server's hot reload re-runs the entry that calls this.
  if (isInitialized()) {
    return;
  }

  // OTEL_SERVICE_NAME still wins, so one deployment can rename itself without a code change.
  const service = env('OTEL_SERVICE_NAME') ?? options.service;
  const environment = env('ENVIRONMENT') ?? env('NODE_ENV') ?? 'development';

  const common = {
    service,
    environment,
    instrumentations: options.instrumentations ?? [],
    logs: true,
    // [no-sensitive-data] Set everywhere, not only when NODE_ENV is production, so what you see
    // locally is what Datadog gets.
    attributeRedactor: ATTRIBUTE_REDACTOR,
    ignoreRoutes: options.ignoreRoutes ?? [],
    // [telemetry-config] Production: every error and slow request, 10% of the rest, decided per
    // whole trace. Elsewhere: everything. Legacy samples 1% at the head, which drops most errors.
    sampling: environment === 'production' ? 'production' : 'development',
    // [safe-telemetry] Flush on a crash. Signals belong to the app: a server drains, then flushes.
    processHandlers: { signals: [], fatalErrors: options.fatalErrors ?? true },
  } satisfies AutotelConfig;

  init({ ...exporter(service, environment), ...common });
}
