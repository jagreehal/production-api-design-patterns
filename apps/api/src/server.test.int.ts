import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEVELOPMENT_JWT_SECRET, Uuid, signCatalogueToken } from '@catalogue/core';

/**
 * Boots the entry point we deploy, the way `pnpm start` does (instrumentation first). Unit and
 * integration tests import modules; only this catches what breaks at load time, such as a named
 * export a CommonJS package's types promise but Node's ESM loader does not provide.
 */
const root = fileURLToPath(new URL('..', import.meta.url));

let child: ChildProcess;
let baseUrl = '';
let output = '';

/** What the server exports, caught the way a collector would: OTLP JSON over HTTP. */
type Exported = { traces: Array<string>; logs: Array<string> };

const exported: Exported = { traces: [], logs: [] };
let collector: Server;

const startCollector = async (): Promise<string> => {
  collector = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      if (request.url === '/v1/traces') {
        exported.traces.push(body);
      }

      if (request.url === '/v1/logs') {
        exported.logs.push(body);
      }

      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  collector.listen(0, '127.0.0.1');
  await once(collector, 'listening');

  return `http://127.0.0.1:${z.object({ port: z.number() }).parse(collector.address()).port}`;
};

const OtlpValue = z
  .object({
    stringValue: z.string().optional(),
    intValue: z.union([z.string(), z.number()]).optional(),
    boolValue: z.boolean().optional(),
  })
  .loose();

const OtlpSpans = z.object({
  resourceSpans: z.array(
    z.object({
      scopeSpans: z.array(
        z.object({
          spans: z.array(
            z.object({
              name: z.string(),
              attributes: z.array(z.object({ key: z.string(), value: OtlpValue })).default([]),
            }),
          ),
        }),
      ),
    }),
  ),
});

/** Every exported span, its attributes flattened to { key: value }. */
const spans = () =>
  exported.traces
    .flatMap((body) => OtlpSpans.parse(JSON.parse(body)).resourceSpans)
    .flatMap((resource) => resource.scopeSpans.flatMap((scope) => scope.spans))
    .map((span) => ({
      name: span.name,
      attributes: Object.fromEntries(
        span.attributes.map(({ key, value }) => [
          key,
          value.stringValue ?? value.boolValue ?? value.intValue,
        ]),
      ),
    }));

const userId = Uuid.parse('00000000-0000-4000-8000-aaaaaaaaaaaa');
const institutionId = '00000000-0000-4000-8000-bbbbbbbbbbbb';
let token = '';

beforeAll(async () => {
  token = await signCatalogueToken(
    { id: userId, institutionId, rights: { [institutionId]: { catalogue: 'Edit' } } },
    { secret: DEVELOPMENT_JWT_SECRET },
  );
  const collectorUrl = await startCollector();
  // A directory the child opens alone: PGlite serves one process at a time.
  const url = `pglite:${mkdtempSync(join(tmpdir(), 'server-smoke-'))}`;
  child = spawn(process.execPath, ['--import', './src/instrumentation.ts', 'src/server.ts'], {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: url,
      PORT: '0',
      NODE_ENV: 'test',
      SHUTDOWN_DRAIN_MS: '500',
      OTEL_EXPORTER_OTLP_ENDPOINT: collectorUrl,
      LOG_LEVEL: 'info',
    },
  });
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    output += chunk;
  });

  const listening = new Promise<string>((resolve, reject) => {
    child.stdout?.on('data', (chunk: string) => {
      output += chunk;
      const match = /listening on :(\d+)/.exec(output);

      if (match?.[1] !== undefined) {
        resolve(match[1]);
      }
    });
    child.once('exit', (code) => {
      reject(new Error(`server exited with ${String(code)} before listening:\n${output}`));
    });
  });

  baseUrl = `http://127.0.0.1:${await listening}`;
});

afterAll(async () => {
  collector.close();

  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
});

describe('the deployed entry point', () => {
  it('starts, connects to the database and reports ready', async () => {
    // Act
    const [health, ready] = await Promise.all([
      fetch(`${baseUrl}/health`),
      fetch(`${baseUrl}/ready`),
    ]);

    // Assert
    expect(health.status).toBe(200);
    expect(ready.status).toBe(200);
  });

  it('refuses /v1 without a user', async () => {
    const response = await fetch(`${baseUrl}/v1/courses/00000000-0000-4000-8000-aaaaaaaaaaaa`);
    expect(response.status).toBe(401);
  });

  it('answers a signed-in caller (the request the telemetry test below reads)', async () => {
    const response = await fetch(`${baseUrl}/v1/courses/00000000-0000-4000-8000-cccccccccccc`, {
      headers: { authorization: `Bearer ${token}`, 'x-request-id': 'smoke-request-1' },
    });

    expect(response.status).toBe(404);
  });

  // Stops the server, which flushes telemetry for the test after it.
  it('on SIGTERM, answers 503 on /ready while draining, then exits cleanly', async () => {
    // Act
    child.kill('SIGTERM');
    await sleep(100);
    const ready = await fetch(`${baseUrl}/ready`);
    const [code] = await once(child, 'exit');

    // Assert
    expect(ready.status).toBe(503);
    expect(code).toBe(0);
    expect(output).toContain('course-catalogue-api stopped');
  });

  // [telemetry-contract] The names dashboards and alerts read. Runs after shutdown has flushed.
  it('exported one wide request span, named by route, with who called and what happened', () => {
    const request = spans().find((span) => span.attributes['request.id'] === 'smoke-request-1');

    expect(request).toMatchObject({
      name: 'GET /v1/courses/:id',
      attributes: {
        'http.route': '/v1/courses/:id',
        'auth.outcome': 'ok',
        'auth.issuer': 'legacy',
        'user.id': userId,
        'institution.id': institutionId,
        'course.id': '00000000-0000-4000-8000-cccccccccccc',
        'error.code': 'NOT_FOUND',
      },
    });
  });

  it('kept the token and probes out of telemetry, and sent Winston logs over OTLP', () => {
    // [no-sensitive-data] Not on any span, under any key.
    expect(exported.traces.join('')).not.toContain(token);
    // [telemetry-config] Probes are not traced.
    expect(
      spans().some((span) => span.name.includes('/health') || span.name.includes('/ready')),
    ).toBe(false);
    // [structured-logs] Winston records reach the Logs API.
    expect(exported.logs.join('')).toContain('course-catalogue-api listening');
  });
});
