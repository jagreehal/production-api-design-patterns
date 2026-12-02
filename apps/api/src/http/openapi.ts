import { createConfig } from 'express-zod-api';
import { Documentation } from 'express-zod-api/documentation';
import { z } from 'zod';
import { INPUT_SOURCES } from './factories.ts';
import { createRouting } from './routing.ts';
import type { RoutingDeps } from './routing.ts';

/** The contract's SemVer. Its major is the path's: /v1 is 1.x. Minor for additions. */
const API_VERSION = '1.0.0';

/** The endpoint inputs that arrive as request headers. Every other input is body or path. */
const HEADER_INPUTS = new Set(['idempotency-key', 'if-match']);

/** Documentation only reads the routing's schemas; no handler runs, so no dep is ever called. */
const unused = (): never => {
  throw new Error('openApiDocument() never calls a handler');
};

const DOCS_DEPS: RoutingDeps = {
  saveCourse: unused,
  updateCourse: unused,
  getCourse: unused,
  findCourses: unused,
  authenticate: unused,
  newId: unused,
  traceparent: unused,
  isReady: unused,
};

/** What each operation's success means. Response components are named from these. */
const SUCCESS = new Map([
  ['getHealth', 'The process is up'],
  ['getReady', 'Ready for traffic'],
  ['createCourse', 'Created: the course, and the soft rules it breaks as warnings'],
  ['getCourse', 'The course'],
  ['findCourses', 'The matching courses; an empty list when none match'],
  ['replaceCourse', 'Saved: the course, and the soft rules it breaks as warnings'],
  ['updateCourse', 'Saved: the course, and the soft rules it breaks as warnings'],
]);

const NOT_SENT_BY_CREATE = 'Not sent by create; documented because saves share one status table';

/** Each error status, by `operationId status` where an operation means more, else by status. */
const FAILURE = new Map([
  [
    '400',
    'VALIDATION_FAILED: the request does not match the schema, details.issues lists each problem; or BAD_REQUEST: the body is not valid JSON',
  ],
  ['401', 'UNAUTHORIZED: no token, or one that is not valid. WWW-Authenticate names the scheme.'],
  ['402', "PAYMENT_REQUIRED: the caller's institution is locked for non-payment"],
  ['403', "FORBIDDEN: the caller can see this institution's catalogue but may not edit it"],
  ['createCourse 403', 'FORBIDDEN: the caller has no Edit rights on the institutionId sent'],
  ['findCourses 403', "FORBIDDEN: the caller has no rights on this institution's catalogue"],
  [
    'findCourses 400',
    'VALIDATION_FAILED: the query does not match the schema, the cursor is not one this API issued, or a token for several institutions sent no institutionId',
  ],
  ['404', 'NOT_FOUND: no such course, or one the caller has no rights to (they answer alike)'],
  ['createCourse 404', NOT_SENT_BY_CREATE],
  [
    '409',
    'INSTITUTION_MISMATCH: the body moves the course to another institution; or IDEMPOTENCY_KEY_IN_USE: a request with this key is still running',
  ],
  ['createCourse 409', 'IDEMPOTENCY_KEY_IN_USE: a request with this key is still running'],
  [
    '412',
    'COURSE_CHANGED: the course was saved since your If-Match (or If-Match was a weak ETag, which never matches); nothing was written',
  ],
  ['createCourse 412', NOT_SENT_BY_CREATE],
  ['428', 'PRECONDITION_REQUIRED: no If-Match; send the ETag from your last read of this course'],
  ['413', 'PAYLOAD_TOO_LARGE: the body is over 1 MB'],
  ['415', 'UNSUPPORTED_MEDIA_TYPE: send the body as application/json'],
  [
    '422',
    'COURSE_REJECTED: hard rules broken, each in details.violations, nothing saved; INSTITUTION_NOT_FOUND; or IDEMPOTENCY_KEY_REUSED: the key was used with another body',
  ],
  ['500', 'INTERNAL_ERROR: quote the requestId to support'],
  ['503', 'NOT_READY: not ready for traffic'],
]);

/** The parts of the generated document the post-processing below reads. */
const Spec = z.looseObject({
  components: z.looseObject({ schemas: z.record(z.string(), z.unknown()) }),
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});

type Spec = z.infer<typeof Spec>;

const Operation = z.looseObject({
  operationId: z.string().optional(),
  parameters: z.array(z.unknown()).default([]),
  responses: z.record(z.string(), z.looseObject({})),
});

type Operation = z.infer<typeof Operation>;

/** A component that only points at another one. */
const Alias = z.strictObject({ $ref: z.string() });

const SCHEMAS = '#/components/schemas/';

/**
 * express-zod-api names a schema after the first route that uses it, then adds a component that
 * only points at it (every course error pointed at `GetHealthNegativeResponse`). Point the
 * references at the real component and drop the alias.
 */
function withoutAliases(spec: Spec): Spec {
  const aliases = new Map<string, string>();

  for (const [name, schema] of Object.entries(spec.components.schemas)) {
    const alias = Alias.safeParse(schema);

    if (alias.success) {
      aliases.set(`${SCHEMAS}${name}`, alias.data.$ref);
    }
  }

  const schemas = Object.fromEntries(
    Object.entries(spec.components.schemas).filter(([name]) => !aliases.has(`${SCHEMAS}${name}`)),
  );

  let text = JSON.stringify({ ...spec, components: { ...spec.components, schemas } });

  for (const [from, to] of aliases) {
    text = text.replaceAll(`"${from}"`, `"${to}"`);
  }

  return Spec.parse(JSON.parse(text));
}

const ETAG = {
  description: "The course's version. Send it back as If-Match on your next PUT or PATCH.",
  schema: { type: 'string', examples: ['"1717200000000"'] },
};

const LOCATION = {
  description: 'The created course: /v1/courses/{id}',
  schema: { type: 'string', examples: ['/v1/courses/0193a1f2-7c4e-7b8a-9f3d-2c6e8a1b4d5f'] },
};

const INSTITUTION_ID = {
  name: 'institutionid',
  in: 'header',
  required: false,
  description:
    'For an API key that covers several institutions: the institution this request acts for. Other tokens name their institution and need no header.',
  schema: { type: 'string', format: 'uuid' },
};

const ETAG_ONLY = { ETag: { $ref: '#/components/headers/ETag' } };

const RETRY_AFTER = {
  description: 'Seconds to wait before retrying.',
  schema: { type: 'integer', examples: [30] },
};

/** Rate limits belong to the gateway (docs/security/gateway-and-node.md); this service never sends 429. */
const TOO_MANY_REQUESTS = {
  description:
    "Too many requests: the gateway's rate limit, before the request reaches this service. Wait Retry-After seconds. The body is the gateway's, not Error.",
  headers: { 'Retry-After': { $ref: '#/components/headers/RetryAfter' } },
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: { message: { type: 'string', examples: ['API rate limit exceeded'] } },
      },
    },
  },
};

const IF_NONE_MATCH = {
  name: 'if-none-match',
  in: 'header',
  required: false,
  description:
    'The ETag of the copy you hold. If the course has not been saved since, the answer is 304 with no body.',
  schema: { type: 'string', examples: ['"1717200000000"'] },
};

/** A read a client can revalidate: Express answers 304 when If-None-Match is the course's ETag. */
function withRevalidation(operation: Operation): Operation {
  return {
    ...operation,
    parameters: [...operation.parameters, { $ref: '#/components/parameters/IfNoneMatch' }],
    responses: {
      ...operation.responses,
      304: { description: 'Not modified: your copy is current. No body.', headers: ETAG_ONLY },
    },
  };
}

const RequestBody = z.looseObject({ content: z.record(z.string(), z.unknown()) });

/** PATCH follows JSON Merge Patch (RFC 7396): its media type is accepted beside application/json. */
function withMergePatch(operation: Operation): Operation {
  const body = RequestBody.safeParse(operation['requestBody']);
  const json = body.data?.content['application/json'];

  if (!body.success || json === undefined) {
    return operation;
  }

  return {
    ...operation,
    requestBody: {
      ...body.data,
      content: { ...body.data.content, 'application/merge-patch+json': json },
    },
  };
}

/**
 * express-zod-api numbers security schemes (HTTP_1); a reader and a code generator get a name
 * that says what it is.
 */
const withSchemeName = (spec: Spec): Spec =>
  Spec.parse(JSON.parse(JSON.stringify(spec).replaceAll('"HTTP_1"', '"bearerAuth"')));

const SERVERS = [
  { url: 'https://api.course-catalogue.example', description: 'Production (an example host)' },
  { url: 'http://localhost:3001', description: 'Local: pnpm dev' },
];

const ETAG_AND_LOCATION = { ...ETAG_ONLY, Location: { $ref: '#/components/headers/Location' } };

const WWW_AUTHENTICATE = {
  description: 'The scheme to authenticate with (RFC 9110).',
  schema: { type: 'string', examples: ['Bearer realm="course-catalogue-api"'] },
};

const WWW_AUTHENTICATE_ONLY = {
  'WWW-Authenticate': { $ref: '#/components/headers/WWWAuthenticate' },
};

/** A course operation, with the institutionid header and the headers each success carries. */
function withCourseHeaders(operation: Operation): Operation {
  const responses = Object.entries(operation.responses).map(([status, response]) => {
    if (status === '401') {
      return [status, { ...response, headers: WWW_AUTHENTICATE_ONLY }] as const;
    }

    // A list has no one version, so a search's answer carries no ETag.
    if (!status.startsWith('2') || operation.operationId === 'findCourses') {
      return [status, response] as const;
    }

    return [
      status,
      { ...response, headers: status === '201' ? ETAG_AND_LOCATION : ETAG_ONLY },
    ] as const;
  });

  return {
    ...operation,
    parameters: [...operation.parameters, { $ref: '#/components/parameters/InstitutionId' }],
    responses: { ...Object.fromEntries(responses), 429: TOO_MANY_REQUESTS },
  };
}

/**
 * The headers express-zod-api cannot declare: the ETag every course response carries, Location on
 * a create, and the institutionid header auth reads. Shared as components and referenced.
 */
function withHeaders(spec: Spec): Spec {
  const paths = Object.entries(spec.paths).map(([path, item]) => {
    if (!path.startsWith('/v1/courses')) {
      return [path, item] as const;
    }

    const operations = Object.entries(item).map(([method, value]) => {
      const operation = Operation.safeParse(value);

      if (!operation.success) {
        return [method, value] as const;
      }

      const withEtag = withCourseHeaders(operation.data);

      if (operation.data.operationId === 'updateCourse') {
        return [method, withMergePatch(withEtag)] as const;
      }

      return [
        method,
        operation.data.operationId === 'getCourse' ? withRevalidation(withEtag) : withEtag,
      ] as const;
    });

    return [path, Object.fromEntries(operations)] as const;
  });

  return {
    ...spec,
    components: {
      ...spec.components,
      headers: {
        ETag: ETAG,
        Location: LOCATION,
        RetryAfter: RETRY_AFTER,
        WWWAuthenticate: WWW_AUTHENTICATE,
      },
      parameters: { InstitutionId: INSTITUTION_ID, IfNoneMatch: IF_NONE_MATCH },
    },
    paths: Object.fromEntries(paths),
  };
}

const OpenApiDocument = z.looseObject({
  openapi: z.string(),
  info: z.looseObject({ title: z.string(), version: z.string() }),
});

export type OpenApiDocument = z.infer<typeof OpenApiDocument>;

/**
 * The OpenAPI document, built from the routing that serves requests. `pnpm contracts` commits
 * it as contracts/openapi.json, where autocatalog reads it.
 */
export function openApiDocument(): OpenApiDocument {
  const documentation = new Documentation({
    routing: createRouting(DOCS_DEPS),
    config: createConfig({ cors: false, inputSources: INPUT_SOURCES }),
    // Only these inputs are headers. Without the list, express-zod-api treats any input named
    // like an IANA header as one, and documented a body field as a header.
    isHeader: (name) => HEADER_INPUTS.has(name),
    info: {
      title: 'Course Catalogue API',
      version: API_VERSION,
      description: [
        'The course catalogue API: courses, with every rule checked before anything is written.',
        '',
        '**Authentication.** Send a bearer token as `Authorization: Bearer <token>`. A token for an API key that covers several institutions names no institution: send the institution id in a `institutionid` header with each request. Without a valid token every operation answers 401.',
        '',
        "**Errors.** Every error is RFC 9457 Problem Details (`application/problem+json`): `type`, `title`, `status` and `detail`, plus a machine-readable `code`, a `requestId` to quote to support, and for some codes `details` (`issues` for 400 VALIDATION_FAILED, `violations` for 422 COURSE_REJECTED). Another institution's course answers 404, like a missing one.",
        '',
        '**Lists.** GET /v1/courses answers a page at a time. A list is complete only once `next` is null: send it back as `cursor` for the next page.',
        '',
        '**Concurrency.** Reads and saves return an `ETag` header. PUT and PATCH require it back as `If-Match`; if the course changed since, they answer 412 COURSE_CHANGED and write nothing.',
        '',
        '**Retries.** Send `Idempotency-Key` on POST so a retried create returns the first course instead of a duplicate. A 429 comes from the gateway: wait the `Retry-After` seconds.',
        '',
        '**Compatibility.** Within /v1, changes only add: new operations, new optional inputs, new response fields, new error and warning codes. Ignore fields and codes you do not know, and handle an unknown error code by its status. A removal or a rename goes to /v2; anything due to go is first marked deprecated and answered with Deprecation and Sunset headers.',
      ].join('\n'),
    },
    server: 'http://localhost:3001',
    composition: 'components',
    hasHeadMethod: false,
    descriptions: {
      positiveResponse: ({ operationId }) => SUCCESS.get(operationId) ?? 'Success',
      negativeResponse: ({ operationId, statusCode }) =>
        FAILURE.get(`${operationId} ${String(statusCode)}`) ??
        FAILURE.get(String(statusCode)) ??
        'Error',
      // Request body components are named after these: CourseInput, CourseChanges.
      requestBody: ({ operationId }) =>
        operationId === 'updateCourse' ? 'Course changes' : 'Course input',
    },
    tags: {
      Courses:
        "Courses in an institution's catalogue: create, read, replace (PUT) and update (PATCH). Every save checks the course rules first and writes the course, its history and a course.saved event together.",
      Health: 'Liveness and readiness probes.',
    },
  });

  const spec = Spec.parse(JSON.parse(documentation.getSpecAsJson()));

  return OpenApiDocument.parse({
    ...withSchemeName(withHeaders(withoutAliases(spec))),
    servers: SERVERS,
  });
}
