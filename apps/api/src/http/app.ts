import express from 'express';
import type { Express } from 'express';
import { attachRouting, createConfig } from 'express-zod-api';
import { INPUT_SOURCES, jsonResultHandler, sendProblem } from './factories.ts';
import { openApiDocument } from './openapi.ts';
import { createRouting } from './routing.ts';
import type { RoutingDeps } from './routing.ts';
import { problemHandler, security } from './security.ts';

export type AppDeps = RoutingDeps;

/** The HTTP layer: express-zod-api routing on a plain Express 5 app, plus the OpenAPI document. */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  // The only ETag is a course's version (ctx.setVersion). Express's own is a hash of any GET body,
  // which put a meaningless ETag on lists.
  app.disable('etag');
  app.use(security({ bodyLimit: '1mb' }));

  const config = createConfig({
    app,
    cors: false,
    inputSources: INPUT_SOURCES,
    // Unknown routes answer with the same error body as everything else.
    errorHandler: jsonResultHandler(200),
    logger: { level: process.env['NODE_ENV'] === 'test' ? 'silent' : 'warn' },
  });

  const document = openApiDocument();

  app.get('/openapi.json', (_request, response) => {
    response.json(document);
  });

  const { notFoundHandler } = attachRouting(config, createRouting(deps));
  app.use(notFoundHandler);
  app.use(problemHandler(sendProblem));

  return app;
}
