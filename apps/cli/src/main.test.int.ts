import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { connect, DEVELOPMENT_JWT_SECRET, Uuid, signCatalogueToken } from '@catalogue/core';
import type { Course } from '@catalogue/core';
import { seedScenario } from '@catalogue/core/seed';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

/**
 * Runs the CLI the way a person does, against a seeded database, with a stand-in OTLP collector:
 * the output is the core's answer, and the trace says the CLI started it.
 */
const run = promisify(execFile);
const main = new URL('main.ts', import.meta.url).pathname;

const Attributes = z
  .array(
    z.object({ key: z.string(), value: z.object({ stringValue: z.string().optional() }).loose() }),
  )
  .default([]);

const OtlpTraces = z.object({
  resourceSpans: z.array(
    z.object({
      resource: z.object({ attributes: Attributes }),
      scopeSpans: z.array(
        z.object({
          spans: z.array(
            z.object({
              traceId: z.string(),
              spanId: z.string(),
              parentSpanId: z.string().optional(),
              name: z.string(),
            }),
          ),
        }),
      ),
    }),
  ),
});

const bodies: Array<string> = [];
let collector: Server;

/** What each run adds to this process's environment. */
type CliEnv = {
  NODE_ENV: string;
  DATABASE_URL: string;
  CATALOGUE_TOKEN: string;
  OTEL_EXPORTER_OTLP_ENDPOINT: string;
};

let env: CliEnv;

let course: Course;

beforeAll(async () => {
  collector = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      if (request.url === '/v1/traces') {
        bodies.push(body);
      }

      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  collector.listen(0, '127.0.0.1');
  await once(collector, 'listening');
  const { port } = z.object({ port: z.number() }).parse(collector.address());

  // A directory, so each CLI run opens what this process seeded (PGlite serves one at a time).
  const url = `pglite:${mkdtempSync(join(tmpdir(), 'cli-test-'))}`;
  const { db, close } = await connect(url);
  const graph = await seedScenario(db, 'university-catalogue', { seed: 1 });
  await close();

  course = graph.courses[0] ?? expect.fail('the scenario seeds courses');

  const token = await signCatalogueToken(
    {
      id: Uuid.parse('00000000-0000-4000-8000-aaaaaaaaaaaa'),
      institutionId: course.institutionId,
      rights: { [course.institutionId]: { catalogue: 'Edit' } },
    },
    { secret: DEVELOPMENT_JWT_SECRET },
  );

  env = {
    NODE_ENV: 'test',
    DATABASE_URL: url,
    CATALOGUE_TOKEN: token,
    OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}`,
  };
});

afterAll(() => {
  collector.close();
});

/** Every exported span, with the service.name of the process that exported it. */
const spans = () =>
  bodies
    .flatMap((body) => OtlpTraces.parse(JSON.parse(body)).resourceSpans)
    .flatMap((resource) => {
      const service = resource.resource.attributes.find((a) => a.key === 'service.name');

      return resource.scopeSpans.flatMap((scope) =>
        scope.spans.map((span) => ({ ...span, service: service?.value.stringValue })),
      );
    });

describe('catalogue courses get', () => {
  it("prints the core's course and its version", async () => {
    const { stdout } = await run(process.execPath, [main, 'courses', 'get', course.id], {
      env: { ...process.env, ...env },
    });

    expect(JSON.parse(stdout)).toMatchObject({
      course: { id: course.id, institutionId: course.institutionId },
      version: expect.stringMatching(/^\d+$/),
    });
  });

  it('exports one trace, rooted in catalogue-cli, with the core’s SQL spans under it', () => {
    const root = spans().find((span) => span.name === 'catalogue courses get');

    expect(root).toMatchObject({ service: 'catalogue-cli' });
    expect(root?.parentSpanId ?? '').toBe('');

    const trace = spans().filter((span) => span.traceId === root?.traceId);

    // The core's query, in the CLI's trace: the core joined it, it did not start its own.
    expect(trace.map((span) => span.name)).toContain('SELECT courses');
    expect(trace.every((span) => span.service === 'catalogue-cli')).toBe(true);
  });
});

describe('catalogue courses update', () => {
  it("saves through the core's rules and prints the new version", async () => {
    // Arrange
    const { stdout } = await run(process.execPath, [main, 'courses', 'get', course.id], {
      env: { ...process.env, ...env },
    });

    const { version } = z.object({ version: z.string() }).parse(JSON.parse(stdout));

    // Act
    const child = execFile(
      process.execPath,
      [main, 'courses', 'update', course.id, '--if-match', version],
      {
        env: { ...process.env, ...env },
      },
    );

    child.stdin?.end(JSON.stringify({ title: 'Renamed from the CLI' }));
    let out = '';
    child.stdout?.on('data', (chunk: string) => (out += chunk));
    const [code] = await once(child, 'exit');

    // Assert
    expect(code).toBe(0);
    expect(JSON.parse(out)).toMatchObject({ course: { title: 'Renamed from the CLI' } });
  });

  it("answers a stale version with the core's CourseChanged, exit 1", async () => {
    const child = execFile(
      process.execPath,
      [main, 'courses', 'update', course.id, '--if-match', '1'],
      {
        env: { ...process.env, ...env },
      },
    );

    child.stdin?.end('{"title":"stale"}');
    let err = '';
    child.stderr?.on('data', (chunk: string) => (err += chunk));
    const [code] = await once(child, 'exit');

    expect(code).toBe(1);
    expect(JSON.parse(err)).toMatchObject({ error: { type: 'CourseChanged' } });
  });
});
