import type { Server } from 'node:http';
import type { Express } from 'express';
import { afterAll, beforeAll, expect } from 'vitest';
import { z } from 'zod';

/** Serves the app on a free port for this test file; returns the base URL getter. */
export function serve(makeApp: () => Express): () => string {
  let server: Server;
  let baseUrl = '';

  beforeAll(() => {
    server = makeApp().listen(0);
    baseUrl = `http://127.0.0.1:${z.object({ port: z.number() }).parse(server.address()).port}`;
  });

  afterAll(() => {
    server.close();
  });

  return () => baseUrl;
}

/**
 * The headers every response carries, success or failure: Helmet's, tuned for a JSON API in
 * src/http/security.ts, plus Cache-Control and Vary. A Helmet upgrade that changes one fails here.
 */
export const SECURITY_HEADERS = {
  'Cache-Control': 'private, no-cache',
  Vary: 'Authorization',
  'Content-Security-Policy': "default-src 'none';frame-ancestors 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Origin-Agent-Cluster': '?1',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'X-Download-Options': 'noopen',
  'X-Frame-Options': 'DENY',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'X-XSS-Protection': '0',
} as const;

/** What every response from the service carries, success or failure. */
export function expectHardened(response: Response): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(response.headers.get(name), name).toBe(value);
  }

  expect(response.headers.has('x-powered-by'), 'X-Powered-By names the framework').toBe(false);
  // CORS is the gateway's. express-zod-api's own (`cors: true`) would answer any origin.
  expect(
    response.headers.has('access-control-allow-origin'),
    'Access-Control-Allow-Origin: CORS belongs to the gateway, not this service',
  ).toBe(false);
  expect(response.headers.get('x-request-id')).toBeTruthy();
  // Errors are RFC 9457 Problem Details; everything else is plain JSON.
  expect(response.headers.get('content-type')).toMatch(
    response.ok ? /^application\/json/ : /^application\/problem\+json/,
  );

  if (response.status === 401) {
    expect(response.headers.get('www-authenticate')).toMatch(/^Bearer /);
  }
}
