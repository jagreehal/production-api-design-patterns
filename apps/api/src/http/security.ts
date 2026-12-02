/**
 * The security middleware every Express service mounts. Defence in depth only: TLS, rate
 * limiting, WAF and edge timeouts belong to the gateway (docs/security/gateway-and-node.md).
 *
 *   app.use(security({ bodyLimit: '1mb' }));  // before routes
 *   ...routes...
 *   app.use(problemHandler(sendProblem));      // after routes, last
 */
import { randomUUID } from 'node:crypto';
import express from 'express';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';
import createHttpError from 'http-errors';
import { requestCtx } from 'autotel';
import { z } from 'zod';

/**
 * Helmet's headers, tuned for a JSON API. Its default CSP is written for HTML pages; an API
 * serves no scripts, styles or frames, so everything is refused and framing is denied.
 */
const apiHelmet = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  },
  frameguard: { action: 'deny' },
});

/**
 * Responses carry one user's data. `private` keeps shared caches (proxies, CDNs) out; `no-cache`
 * lets the client keep its copy but revalidate every time, so a GET with If-None-Match gets a 304.
 * Vary: a cache must not hand one caller's answer to another. Helmet does not set Cache-Control.
 */
const privateRevalidate: RequestHandler = (_request, response, next) => {
  response.set('Cache-Control', 'private, no-cache');
  response.vary('Authorization');
  next();
};

export const securityHeaders: Array<RequestHandler> = [apiHelmet, privateRevalidate];

/** The gateway's id is echoed into bodies and logs, so only a short token-shaped one is kept. */
const REQUEST_ID = /^[\w.-]{1,128}$/;

/** Keeps the gateway's x-request-id (Kong's correlation-id plugin sets it) or makes one. */
export const requestId: RequestHandler = (request, response, next) => {
  const fromGateway = request.header('x-request-id');
  const id = fromGateway !== undefined && REQUEST_ID.test(fromGateway) ? fromGateway : randomUUID();
  response.locals['requestId'] = id;
  response.set('x-request-id', id);
  // The id a client quotes to support finds the trace.
  requestCtx.setAttribute('request.id', id);
  next();
};

/** The id `requestId` stored; a fresh one if that middleware was not mounted. */
export const requestIdOf = (response: Response): string =>
  z
    .string()
    .catch(() => randomUUID())
    .parse(response.locals['requestId']);

/** PATCH follows JSON Merge Patch (RFC 7396), so its media type is read as JSON too. */
const JSON_TYPES = ['application/json', 'application/merge-patch+json'];

const WRITES = new Set(['POST', 'PUT', 'PATCH']);

/**
 * A write whose body is not JSON answers 415. Without this, express.json skips the body, the
 * route sees no fields, and a PATCH saves the course unchanged with a 200.
 */
export const requireJson: RequestHandler = (request, _response, next) => {
  next(
    WRITES.has(request.method) && request.is(JSON_TYPES) === false
      ? createHttpError(415, 'Send the body as application/json')
      : undefined,
  );
};

/** Everything that runs before routes, in order. The body limit is a backstop for the gateway's. */
export const security = ({ bodyLimit }: { bodyLimit: string }): Array<RequestHandler> => [
  requestId,
  ...securityHeaders,
  requireJson,
  express.json({ limit: bodyLimit, type: JSON_TYPES }),
];

export type SendProblem = (error: Error, request: Request, response: Response) => void;

/**
 * The last handler, sending the service's own error body. Body-parser failures (malformed JSON,
 * over the limit) happen before any route; without this, Express answers them in HTML with the
 * stack trace.
 */
export const problemHandler =
  (send: SendProblem): ErrorRequestHandler =>
  // oxlint-disable-next-line max-params -- Express knows an error handler by its four parameters
  (error, request, response, _next) => {
    send(error instanceof Error ? error : new Error(String(error)), request, response);
  };
