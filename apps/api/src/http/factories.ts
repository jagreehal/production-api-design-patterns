import { STATUS_CODES } from 'node:http';
import { createStringRedactor, requestCtx } from 'autotel';
import createHttpError from 'http-errors';
import { EndpointsFactory, InputValidationError, Middleware, ResultHandler } from 'express-zod-api';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { CatalogueUser } from '@catalogue/core';
import { ATTRIBUTE_REDACTOR } from '@catalogue/core/telemetry';
import { ApiProblem, validationProblem } from './errors.ts';
import { logger } from '../logger.ts';
import { requestIdOf } from './security.ts';
import { tokenOf } from './auth.ts';

declare module 'express-zod-api' {
  interface TagOverrides {
    Courses: unknown;
    Health: unknown;
  }
}

/** Where a 400 VALIDATION_FAILED found each problem in the request. */
const ValidationDetails = z
  .object({
    issues: z.array(
      z.object({
        path: z.string().describe('The field, dotted: `assessments.0.weight`'),
        message: z.string(),
      }),
    ),
  })
  .meta({
    id: 'ValidationDetails',
    examples: [
      {
        issues: [
          {
            path: 'assessments.0.weight',
            message: 'Too small: expected number to be >=0',
          },
        ],
      },
    ],
  });

/** Every hard rule a 422 COURSE_REJECTED save broke. */
const RejectionDetails = z
  .object({
    violations: z.array(
      z.object({
        code: z
          .string()
          .describe(
            'The rule: DUPLICATE_CODE, CODE_MATCHES_PREVIOUS_CODE, DUPLICATE_PREVIOUS_CODE, PREVIOUS_CODE_MATCHES_CODE, DUPLICATE_EXTERNAL_CODE, EXTERNAL_CODE_NOT_ALLOWED, DUPLICATE_ASSESSMENT, INVALID_ASSESSMENT, INVALID_PREREQUISITE, DUPLICATE_PREREQUISITE, WEIGHTS_MUST_TOTAL_100. New rules may add codes.',
          ),
        message: z.string(),
        courseId: z
          .string()
          .optional()
          .describe('On a clash: the course that already holds the identifier.'),
      }),
    ),
  })
  .meta({
    id: 'RejectionDetails',
    examples: [
      {
        violations: [
          {
            code: 'DUPLICATE_CODE',
            message:
              "The code 'CS101' matches the code on course: 0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f",
            courseId: '0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f',
          },
        ],
      },
    ],
  });

/** Where each problem type is described. A `type` is an identifier first; this one also resolves to docs. */
export const PROBLEM_TYPES = 'https://jagreehal.github.io/production-api-design-patterns/problems/';

/** The media type of every error body (RFC 9457). */
export const PROBLEM_JSON = 'application/problem+json';

/**
 * Every error response has this shape: RFC 9457 Problem Details, so generic clients and gateways
 * read it, plus this API's extension members (code, requestId, details).
 */
export const ErrorBody = z
  .object({
    type: z
      .url()
      .describe(
        'Identifies the problem: the code, as a URI. Stable, like code; a generic client can branch on it.',
      ),
    title: z.string().describe("The status's reason phrase. Same for every occurrence of a type."),
    status: z.number().int().describe('The HTTP status, repeated for clients that lose it.'),
    detail: z.string().describe('For people: this occurrence. It may change; do not parse it.'),
    code: z
      .string()
      .describe(
        'Machine-readable and stable: branch on it, not on detail. BAD_REQUEST (a body that is not valid JSON), VALIDATION_FAILED, UNAUTHORIZED, PAYMENT_REQUIRED, FORBIDDEN, NOT_FOUND, METHOD_NOT_ALLOWED, INSTITUTION_NOT_FOUND, INSTITUTION_MISMATCH, COURSE_CHANGED, PRECONDITION_REQUIRED, COURSE_REJECTED, IDEMPOTENCY_KEY_IN_USE, IDEMPOTENCY_KEY_REUSED, PAYLOAD_TOO_LARGE, UNSUPPORTED_MEDIA_TYPE, INTERNAL_ERROR, NOT_READY. New codes may be added; treat an unknown one by its status.',
      ),
    requestId: z.string().describe('Quote it to support; it is in our logs and traces'),
    details: z
      .union([ValidationDetails, RejectionDetails])
      .optional()
      .describe('issues on VALIDATION_FAILED, violations on COURSE_REJECTED; absent otherwise'),
  })
  .meta({ id: 'Problem' });

const CODES = new Map<number, string>([
  [400, 'BAD_REQUEST'],
  [401, 'UNAUTHORIZED'],
  [402, 'PAYMENT_REQUIRED'],
  [403, 'FORBIDDEN'],
  [404, 'NOT_FOUND'],
  [405, 'METHOD_NOT_ALLOWED'],
  [409, 'CONFLICT'],
  [412, 'PRECONDITION_FAILED'],
  [413, 'PAYLOAD_TOO_LARGE'],
  [415, 'UNSUPPORTED_MEDIA_TYPE'],
  [422, 'UNPROCESSABLE'],
  [428, 'PRECONDITION_REQUIRED'],
]);

/** body-parser's error for a body that is not JSON. */
const MalformedJson = z.object({ type: z.literal('entity.parse.failed'), status: z.literal(400) });

/** Whatever was thrown, as the problem the client sees. Only ApiProblem messages reach clients verbatim. */
function toProblem(error: Error): ApiProblem {
  if (error instanceof ApiProblem) {
    return error;
  }

  if (error instanceof InputValidationError) {
    return validationProblem(error.cause);
  }

  // body-parser wraps it with createError(400, err): status and expose are added, but it stays a SyntaxError.
  // Its message quotes the body, so the client gets a fixed one.
  if (MalformedJson.safeParse(error).success) {
    return new ApiProblem({
      status: 400,
      code: 'BAD_REQUEST',
      message: 'The body is not valid JSON',
      cause: error,
    });
  }

  // Trust a status only from http-errors' own class (our 401, body-parser's 413, routing).
  // Anything merely shaped like one, say a client library's { status, expose }, is a 500.
  const { statusCode, message, expose } =
    error instanceof createHttpError.HttpError ? error : createHttpError(500);

  return new ApiProblem({
    status: statusCode,
    code: CODES.get(statusCode) ?? 'INTERNAL_ERROR',
    message: expose ? message : 'Internal error, please try again or contact support',
    cause: error,
  });
}

const NEGATIVE_STATUSES = [400, 401, 403, 404, 409, 412, 422, 500, 503] as const;

/**
 * The statuses a domain error may map to: status tables use it, so a domain error cannot map to
 * a 2xx. Transport statuses (body-parser's 413) are not domain answers; routes document those
 * themselves.
 */
export type ErrorStatus = (typeof NEGATIVE_STATUSES)[number];

// The log line also goes to stdout, which no span processor sees: redact it the way spans are.
const redactText = createStringRedactor(ATTRIBUTE_REDACTOR);

/** The shared error body. Also the app's last Express error handler, so nothing answers in HTML. */
/** The statuses that refuse a caller: kept as log lines, since sampling drops most 4xx traces. */
const REFUSALS = new Set([401, 402, 403]);

/**
 * One line per refused request, so a token sweep or a cross-institution probe stays visible after
 * trace sampling. The path only: a query string can carry anything.
 */
function logRefusal(problem: ApiProblem, request: Request, requestId: string): void {
  logger.warn('security.denied', {
    code: problem.code,
    status: problem.status,
    requestId,
    method: request.method,
    path: request.path,
    tokenPresent: tokenOf((name) => request.header(name)) !== undefined,
  });
}

export function sendProblem(error: Error, request: Request, response: Response): void {
  const problem = toProblem(error);
  const requestId = requestIdOf(response);

  requestCtx.setAttribute('error.code', problem.code);

  if (REFUSALS.has(problem.status)) {
    logRefusal(problem, request, requestId);
  }

  // [error-context] A 4xx is the API working as designed. A 5xx keeps its cause on the span (status
  // ERROR, stack included) and in one log line, while the client sees a generic message.
  if (problem.status >= 500) {
    const cause = problem.cause instanceof Error ? problem.cause : error;
    requestCtx.recordError(cause);
    logger.error('request failed', {
      code: problem.code,
      requestId,
      error: {
        name: cause.name,
        message: redactText(cause.message),
        stack: cause.stack === undefined ? undefined : redactText(cause.stack),
      },
    });
  }

  // RFC 9110: a 401 names the scheme to authenticate with.
  if (problem.status === 401) {
    response.set('WWW-Authenticate', 'Bearer realm="course-catalogue-api"');
  }

  response
    .status(problem.status)
    .type(PROBLEM_JSON)
    .send(
      JSON.stringify({
        type: `${PROBLEM_TYPES}${problem.code.toLowerCase().replaceAll('_', '-')}`,
        title: STATUS_CODES[problem.status] ?? 'Error',
        status: problem.status,
        detail: problem.message,
        code: problem.code,
        requestId,
        ...(problem.details !== undefined && { details: problem.details }),
      }),
    );
}

/** JSON results with one success status, and the shared error body for every failure. */
const makeJsonResultHandler = (successStatus: number) =>
  new ResultHandler({
    positive: (output) => ({ statusCode: successStatus, schema: output }),
    negative: { statusCode: [...NEGATIVE_STATUSES], schema: ErrorBody, mimeType: PROBLEM_JSON },
    handler: ({ error, output, request, response }) => {
      if (error) {
        sendProblem(error, request, response);

        return;
      }

      response.status(successStatus).json(output);
    },
  });

/** express-zod-api's inferred handler type, named once rather than spelled out. */
export type JsonResultHandler = ReturnType<typeof makeJsonResultHandler>;

export function jsonResultHandler(successStatus: number): JsonResultHandler {
  return makeJsonResultHandler(successStatus);
}

export type Authenticate = (request: Request) => Promise<CatalogueUser | undefined>;

/**
 * Who is calling. The function is injected (src/http/auth.ts in the server, a fake in tests);
 * the `security` entry is what the OpenAPI document says clients must send.
 */
const makeAuthMiddleware = (authenticate: Authenticate) =>
  new Middleware({
    security: { type: 'bearer', format: 'JWT' },
    statusCode: [401, 402],
    handler: async ({ request }) => {
      const user = await authenticate(request);

      if (!user) {
        requestCtx.setAttribute('auth.outcome', 'rejected');
        throw createHttpError(401, 'Authentication required');
      }

      // As in the legacy app: an institution locked for non-payment reaches only users, invoices
      // and institutions. /v1 serves none of those, so every route answers 402.
      if (user.lockedForNonPayment === true) {
        requestCtx.setAttribute('auth.outcome', 'payment_required');
        throw createHttpError(402, 'Payment required');
      }

      // [request-context] Who called, on the request span: bounded ids, never the token.
      requestCtx.setAttributes({
        'auth.outcome': 'ok',
        'user.id': user.id,
        ...(user.institutionId !== undefined &&
          user.institutionId !== null && { 'institution.id': user.institutionId }),
        ...(user.internal === true && { 'user.internal': true }),
      });

      return { user };
    },
  });

/**
 * Lets a handler send the version it read or wrote as the ETag a client returns in If-Match, and
 * a created resource's path as Location.
 */
export const etagMiddleware = new Middleware({
  handler: ({ response }) =>
    Promise.resolve({
      setVersion: (version: string) => {
        response.set('ETag', `"${version}"`);
      },
      setLocation: (path: string) => {
        response.set('Location', path);
      },
    }),
});

export type AuthMiddleware = ReturnType<typeof makeAuthMiddleware>;

export function authMiddleware(authenticate: Authenticate): AuthMiddleware {
  return makeAuthMiddleware(authenticate);
}

/**
 * Headers feed endpoint input on writes (If-Match, Idempotency-Key). They come first, so a body
 * or path field always wins over a header of the same name.
 */
export const INPUT_SOURCES = {
  post: ['headers', 'body', 'params'],
  put: ['headers', 'body', 'params'],
  patch: ['headers', 'body', 'params'],
} as const satisfies Partial<
  Record<'post' | 'put' | 'patch', Array<'headers' | 'body' | 'params'>>
>;

export const okFactory = new EndpointsFactory(jsonResultHandler(200));
export const createdFactory = new EndpointsFactory(jsonResultHandler(201));

/**
 * Endpoint factories for routes that need a signed-in caller: `ctx.user` is who called, and
 * `ctx.setVersion` sends an ETag. Every domain's routes build from these.
 */
const makeSignedInFactories = (authenticate: Authenticate) => ({
  ok: okFactory.addMiddleware(authMiddleware(authenticate)).addMiddleware(etagMiddleware),
  created: createdFactory.addMiddleware(authMiddleware(authenticate)).addMiddleware(etagMiddleware),
});

/** express-zod-api's inferred factory types, named once rather than spelled out. */
export type SignedInFactories = ReturnType<typeof makeSignedInFactories>;

export function signedInFactories(authenticate: Authenticate): SignedInFactories {
  return makeSignedInFactories(authenticate);
}
