import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { emitterPublisher, relayOnce, startRelay } from './relay.ts';
import type { OutboxEvent, OutboxStore } from './relay.ts';

const now = new Date('2026-06-01T00:00:00Z');

const event = (id: string): OutboxEvent => ({
  id,
  type: 'course.saved',
  payload: { courseId: id },
  occurredAt: now,
});

const storeWith = (events: Array<OutboxEvent>) => {
  const store = mock<OutboxStore>();
  store.claim.mockResolvedValueOnce(events).mockResolvedValue([]);
  store.markFailed.mockResolvedValue('retry');

  return store;
};

describe('relayOnce', () => {
  it('emits each claimed event under its type, in order, and marks it published', async () => {
    // Arrange
    const store = storeWith([event('1'), event('2')]);
    const emitter = new EventEmitter();
    const heard: Array<string> = [];
    emitter.on('course.saved', (e: OutboxEvent) => heard.push(e.id));

    // Act
    const result = await relayOnce(
      {},
      { store, publisher: emitterPublisher(emitter), now: () => now },
    );

    // Assert
    expect(result).toEqual({ published: 2, failed: 0 });
    expect(heard).toEqual(['1', '2']);
    expect(store.markPublished.mock.calls).toEqual([
      ['1', now],
      ['2', now],
    ]);
  });

  it('records a failed publish for retry and still publishes the rest', async () => {
    // Arrange
    const store = storeWith([event('1'), event('2')]);

    const publisher = {
      publish: vi.fn().mockRejectedValueOnce(new Error('broker down')).mockResolvedValue(undefined),
    };

    // Act
    const result = await relayOnce({}, { store, publisher });

    // Assert
    expect(result).toEqual({ published: 1, failed: 1 });
    expect(store.markFailed).toHaveBeenCalledWith('1', 'broker down');
    expect(store.markPublished).toHaveBeenCalledWith('2', expect.any(Date));
  });
});

describe('startRelay', () => {
  it('publishes until stopped, and stop waits for the batch in flight', async () => {
    // Arrange
    const store = storeWith([event('1')]);
    const emitter = new EventEmitter();

    const heard = new Promise((resolve) => {
      emitter.once('course.saved', resolve);
    });

    // Act
    const relay = startRelay({ pollMs: 10 }, { store, publisher: emitterPublisher(emitter) });
    await heard;
    await relay.stop();

    // Assert
    expect(store.markPublished).toHaveBeenCalledWith('1', expect.any(Date));
  });
});
