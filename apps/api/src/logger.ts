import winston from 'winston';

/**
 * Plain Winston, JSON to stdout, as catalogue-observability-workshop teaches. No OTel imports:
 * instrumentation.ts patches Winston, so every line carries trace_id and span_id and also
 * reaches the OTel Logs API. Log ids and outcomes as fields, never whole bodies or tokens.
 */
export const logger = winston.createLogger({
  level:
    process.env['LOG_LEVEL'] === undefined || process.env['LOG_LEVEL'] === ''
      ? 'info'
      : process.env['LOG_LEVEL'],
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
  silent: process.env['NODE_ENV'] === 'test' && process.env['LOG_LEVEL'] === undefined,
});
