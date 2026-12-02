import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CONTRACT_PATH, MACHINE_PATH, contractText, machineText } from './contract.ts';
import { SAVE_COURSE_STATUSES } from './errors.ts';
import { openApiDocument } from './openapi.ts';

describe('contracts/openapi.json', () => {
  it('matches the routing, so docs and drift checks see what the API serves (run pnpm contracts)', () => {
    expect(readFileSync(CONTRACT_PATH, 'utf8')).toBe(contractText());
  });

  it("matches saveCourse's code, so the catalog's diagram is the workflow that runs (run pnpm contracts)", () => {
    expect(readFileSync(MACHINE_PATH, 'utf8')).toBe(machineText());
  });

  it('documents every course operation with its error responses', () => {
    // Act
    const document = openApiDocument();

    // Assert
    expect(document).toMatchObject({
      paths: {
        '/v1/courses': { post: { operationId: 'createCourse', responses: { 201: {}, 422: {} } } },
        '/v1/courses/{id}': {
          get: { operationId: 'getCourse', responses: { 404: {} } },
          put: { operationId: 'replaceCourse', responses: { 409: {}, 422: {} } },
        },
      },
    });
  });

  it('declares the headers a client chains calls with: ETag on every course answer, Location on a create', () => {
    // Arrange
    const etag = { ETag: { $ref: '#/components/headers/ETag' } };

    // Act
    const document = openApiDocument();

    // Assert
    expect(document).toMatchObject({
      paths: {
        '/v1/courses': {
          post: {
            responses: {
              201: { headers: { ...etag, Location: { $ref: '#/components/headers/Location' } } },
            },
          },
        },
        '/v1/courses/{id}': {
          get: { responses: { 200: { headers: etag } } },
          put: { responses: { 200: { headers: etag } } },
          patch: { responses: { 200: { headers: etag } } },
        },
      },
    });
  });

  it("documents the gateway's 429 on every course operation, since institutions will meet it", () => {
    // Act
    const document = openApiDocument();

    // Assert
    const tooMany = { 429: { headers: { 'Retry-After': {} } } };

    expect(document).toMatchObject({
      paths: {
        '/v1/courses': { get: { responses: tooMany }, post: { responses: tooMany } },
        '/v1/courses/{id}': {
          get: { responses: tooMany },
          put: { responses: tooMany },
          patch: { responses: tooMany },
        },
      },
    });
  });

  it('names every schema after what it is, not after the first route that used it', () => {
    // Act
    const text = JSON.stringify(openApiDocument());

    // Assert: express-zod-api's fallback names are method plus path: `GetHealthNegativeResponse`.
    expect(text).not.toMatch(/"(Get|Post|Put|Patch)(V1|Health|Ready)\w*"/);
  });

  it('documents every status a save can answer with, on create and replace', () => {
    // Arrange
    const responses = Object.fromEntries(SAVE_COURSE_STATUSES.map((status) => [status, {}]));

    // Act
    const document = openApiDocument();

    // Assert
    expect(document).toMatchObject({
      paths: {
        '/v1/courses': { post: { responses } },
        '/v1/courses/{id}': { put: { responses } },
      },
    });
  });

  // General checks any OpenAPI linter would make. Spectral does not read OpenAPI 3.2 yet, so the
  // rules that matter are here, where every test run applies them.
  it('passes the general checks: named schemes, a real server, a description and id on every operation', () => {
    // Arrange
    const Document = z.looseObject({
      servers: z.array(z.object({ url: z.string(), description: z.string() })),
      components: z.looseObject({ securitySchemes: z.record(z.string(), z.unknown()) }),
      paths: z.record(
        z.string(),
        z.record(
          z.string(),
          z.looseObject({ operationId: z.string().optional(), description: z.string().optional() }),
        ),
      ),
    });

    // Act
    const document = Document.parse(openApiDocument());

    const undescribed = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, op]) => op.operationId === undefined || (op.description ?? '') === '')
        .map(([method]) => `${method} ${path}`),
    );

    // Assert
    expect(Object.keys(document.components.securitySchemes)).toEqual(['bearerAuth']);
    expect(document.servers.some((server) => server.url.startsWith('https://'))).toBe(true);
    expect(undescribed).toEqual([]);
  });

  it('sends every error as RFC 9457 Problem Details', () => {
    // Arrange
    const Responses = z.record(
      z.string(),
      z.looseObject({ content: z.record(z.string(), z.unknown()).optional() }),
    );

    const paths = z
      .record(z.string(), z.record(z.string(), z.looseObject({ responses: Responses })))
      .parse(openApiDocument().paths);

    // Act: every 4xx and 5xx this service sends (429 is the gateway's, 304 has no body).
    const notProblems = Object.entries(paths).flatMap(([path, item]) =>
      Object.entries(item).flatMap(([method, op]) =>
        Object.entries(op.responses)
          .filter(
            ([status, response]) =>
              /^[45]/.test(status) && status !== '429' && response.content !== undefined,
          )
          .filter(([, response]) => !('application/problem+json' in (response.content ?? {})))
          .map(([status]) => `${method} ${path} ${status}`),
      ),
    );

    // Assert
    expect(notProblems).toEqual([]);
  });

  it('documents 400 on every operation that takes input, so a new route cannot forget it', () => {
    // Arrange
    const Operation = z.looseObject({
      parameters: z.array(z.looseObject({})).optional(),
      requestBody: z.looseObject({}).optional(),
      responses: z.record(z.string(), z.looseObject({})),
    });

    const methods = new Set(['get', 'put', 'post', 'patch', 'delete']);

    const paths = z
      .record(z.string(), z.record(z.string(), z.unknown()))
      .parse(openApiDocument().paths);

    // Act
    const missing = Object.entries(paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([method]) => methods.has(method))
        .map(([method, raw]) => ({
          name: `${method.toUpperCase()} ${path}`,
          op: Operation.parse(raw),
        }))
        .filter(({ op }) => (op.parameters?.length ?? 0) > 0 || op.requestBody !== undefined)
        .filter(({ op }) => !('400' in op.responses))
        .map(({ name }) => name),
    );

    // Assert
    expect(missing).toEqual([]);
  });
});
