import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { dropIncomingTrace, trustsIncomingTrace } from './trace-trust.ts';

describe('incoming trace headers', () => {
  it('are not trusted unless TRUST_INCOMING_TRACE is true', () => {
    expect(trustsIncomingTrace({})).toBe(false);
    expect(trustsIncomingTrace({ TRUST_INCOMING_TRACE: 'yes' })).toBe(false);
    expect(trustsIncomingTrace({ TRUST_INCOMING_TRACE: 'true' })).toBe(true);
  });

  it("are dropped before the span starts, so a caller cannot choose the request's trace", () => {
    // Arrange
    const request = new IncomingMessage(new Socket());
    request.headers = {
      traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
      tracestate: 'vendor=x',
      baggage: 'user=someone',
      authorization: 'Bearer kept',
    };

    // Act
    dropIncomingTrace(request);

    // Assert
    expect(request.headers).toEqual({ authorization: 'Bearer kept' });
  });
});
