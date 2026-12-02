import express from 'express';
import { describe, expect, it } from 'vitest';
import { expectHardened, serve } from '../../test/http.ts';
import { problemHandler, requestIdOf, security } from './security.ts';

/** The middleware alone, on a bare app: the way any service mounts it. */
const baseUrl = serve(() => {
  const app = express();
  app.disable('x-powered-by');
  app.use(security({ bodyLimit: '1kb' }));
  app.post('/echo', (_request, response) => {
    response.json({ requestId: requestIdOf(response) });
  });
  app.use(
    problemHandler((error, _request, response) => {
      response
        .status(500)
        .type('application/problem+json')
        .json({ code: 'CAUGHT', detail: error.message });
    }),
  );

  return app;
});

const post = (body: string, headers: Record<string, string> = {}) =>
  fetch(`${baseUrl()}/echo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });

describe('security middleware', () => {
  it('hardens a successful response', async () => {
    const response = await post('{"a":1}');

    expect(response.status).toBe(200);
    expectHardened(response);
  });

  it("keeps the gateway's request id, in the header and for handlers", async () => {
    const response = await post('{}', { 'x-request-id': 'kong-abc.123' });

    expect(response.headers.get('x-request-id')).toBe('kong-abc.123');
    expect(await response.json()).toMatchObject({ requestId: 'kong-abc.123' });
  });

  it('replaces a request id that is not token-shaped rather than echoing it', async () => {
    const response = await post('{}', { 'x-request-id': 'evil\tinjected <script>' });

    expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    ['malformed JSON', '{"a":'],
    ['a body over the limit', JSON.stringify({ a: 'x'.repeat(2048) })],
  ])('hands %s to the problem handler, never the HTML stack-trace page', async (_name, body) => {
    const response = await post(body);

    expectHardened(response);
    expect(await response.json()).toMatchObject({ code: 'CAUGHT' });
  });
});
