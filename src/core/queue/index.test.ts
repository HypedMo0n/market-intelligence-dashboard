import {
  backoffMs,
  enqueue,
  MAX_ATTEMPTS,
  markFailed,
  markInFlight,
  markSucceeded,
  prune,
  queueMessage,
  readyItems,
  summarise,
  type QueueItem,
} from './index';

const NOW = '2026-05-17T13:00:00.000Z';
const LATER = '2026-05-17T14:00:00.000Z';

const add = (queue: QueueItem[], over: Partial<Parameters<typeof enqueue>[1]> = {}) =>
  enqueue(queue, {
    id: 'q1',
    operation: 'create_screenshot',
    idempotencyKey: 'key-1',
    payload: {},
    now: NOW,
    ...over,
  });

describe('enqueue', () => {
  it('adds a pending item', () => {
    const queue = add([]);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ status: 'pending', attempts: 0 });
  });

  it('is idempotent on the idempotency key', () => {
    // A double tap, or a local write retried after a crash, must not queue two.
    const queue = add(add([]), { id: 'q2' });
    expect(queue).toHaveLength(1);
  });

  it('allows a genuinely different operation', () => {
    const queue = add(add([]), { id: 'q2', operation: 'save_correction', idempotencyKey: 'key-2' });
    expect(queue).toHaveLength(2);
  });
});

describe('readyItems', () => {
  it('orders by operation dependency, not by insertion', () => {
    let queue: QueueItem[] = [];
    queue = add(queue, { id: 'correction', operation: 'save_correction', idempotencyKey: 'k-c' });
    queue = add(queue, { id: 'upload', operation: 'upload_derivative', idempotencyKey: 'k-u' });
    queue = add(queue, { id: 'create', operation: 'create_screenshot', idempotencyKey: 'k-s' });

    expect(readyItems(queue, NOW).map((i) => i.id)).toEqual(['create', 'upload', 'correction']);
  });

  it('holds an item until its dependency succeeds', () => {
    let queue: QueueItem[] = [];
    queue = add(queue, { id: 'create', idempotencyKey: 'k-s' });
    queue = add(queue, {
      id: 'upload', operation: 'upload_derivative', idempotencyKey: 'k-u', dependsOn: ['create'],
    });

    expect(readyItems(queue, NOW).map((i) => i.id)).toEqual(['create']);

    queue = markSucceeded(queue, 'create');
    expect(readyItems(queue, NOW).map((i) => i.id)).toEqual(['upload']);
  });

  it('treats a pruned dependency as satisfied', () => {
    let queue: QueueItem[] = [];
    queue = add(queue, {
      id: 'upload', operation: 'upload_derivative', idempotencyKey: 'k-u', dependsOn: ['gone'],
    });
    expect(readyItems(queue, NOW)).toHaveLength(1);
  });

  it('respects backoff', () => {
    let queue = add([]);
    queue = markInFlight(queue, 'q1');
    queue = markFailed(queue, 'q1', { code: 'network', message: 'offline', retryable: true, now: NOW, random: () => 1 });

    expect(readyItems(queue, NOW)).toHaveLength(0);
    expect(readyItems(queue, LATER)).toHaveLength(1);
  });

  it('excludes items that exhausted their attempts', () => {
    let queue = add([]);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      queue = markInFlight(queue, 'q1');
      queue = markFailed(queue, 'q1', { code: 'network', message: 'x', retryable: true, now: NOW, random: () => 0 });
    }
    expect(readyItems(queue, LATER)).toHaveLength(0);
  });

  it('is deterministic for equally-ranked items', () => {
    let queue: QueueItem[] = [];
    queue = add(queue, { id: 'b', idempotencyKey: 'k-b' });
    queue = add(queue, { id: 'a', idempotencyKey: 'k-a' });
    expect(readyItems(queue, NOW).map((i) => i.id)).toEqual(['a', 'b']);
  });
});

describe('failure handling', () => {
  it('abandons a non-retryable failure immediately', () => {
    let queue = add([]);
    queue = markInFlight(queue, 'q1');
    queue = markFailed(queue, 'q1', {
      code: 'source_image_deleted', message: 'The source image is gone.', retryable: false, now: NOW,
    });
    expect(queue[0].status).toBe('abandoned');
    expect(queue[0].attempts).toBe(1);
  });

  it('retries a retryable failure with growing backoff', () => {
    let queue = add([]);
    const delays: number[] = [];
    for (let i = 0; i < 3; i++) {
      queue = markInFlight(queue, 'q1');
      // `now` is held fixed so each delay is measured from the same origin.
      queue = markFailed(queue, 'q1', { code: 'network', message: 'x', retryable: true, now: NOW, random: () => 1 });
      delays.push(new Date(queue[0].nextAttemptAt).getTime() - new Date(NOW).getTime());
    }
    expect(delays).toEqual([2000, 4000, 8000]);
  });

  it('clears the error on success', () => {
    let queue = add([]);
    queue = markInFlight(queue, 'q1');
    queue = markFailed(queue, 'q1', { code: 'network', message: 'x', retryable: true, now: NOW });
    queue = markSucceeded(queue, 'q1');
    expect(queue[0].lastError).toBeUndefined();
    expect(queue[0].status).toBe('succeeded');
  });
});

describe('backoffMs', () => {
  it('grows and caps at five minutes', () => {
    expect(backoffMs(0, () => 1)).toBe(1000);
    expect(backoffMs(3, () => 1)).toBe(8000);
    expect(backoffMs(30, () => 1)).toBeLessThanOrEqual(300_000);
  });

  it('applies jitter between 50 and 100 percent', () => {
    expect(backoffMs(2, () => 0)).toBe(2000);
    expect(backoffMs(2, () => 1)).toBe(4000);
  });
});

describe('prune', () => {
  it('removes succeeded items and their dangling dependencies', () => {
    let queue: QueueItem[] = [];
    queue = add(queue, { id: 'create', idempotencyKey: 'k-s' });
    queue = add(queue, {
      id: 'upload', operation: 'upload_derivative', idempotencyKey: 'k-u', dependsOn: ['create'],
    });
    queue = markSucceeded(queue, 'create');

    const pruned = prune(queue);
    expect(pruned).toHaveLength(1);
    expect(pruned[0].id).toBe('upload');
    expect(pruned[0].dependsOn).toEqual([]);
  });
});

describe('summarise and queueMessage', () => {
  it('reports a settled queue', () => {
    const summary = summarise([]);
    expect(summary.settled).toBe(true);
    expect(queueMessage(summary, true)).toBeNull();
  });

  it('reassures rather than alarms when offline', () => {
    const message = queueMessage(summarise(add([])), false)!;
    expect(message.title).toMatch(/saved on this device/i);
    expect(message.body).toMatch(/nothing is lost/i);
  });

  it('never blames the user or says "error"', () => {
    const cases = [
      queueMessage(summarise(add([])), false),
      queueMessage(summarise(add([])), true),
      queueMessage({ pending: 0, inFlight: 0, failed: 0, abandoned: 2, settled: false }, true),
    ];
    for (const message of cases) {
      if (!message) continue;
      const text = `${message.title} ${message.body}`.toLowerCase();
      for (const word of ['error', 'failed', 'you forgot', 'invalid', 'wrong']) {
        expect(text).not.toContain(word);
      }
    }
  });

  it('explains that abandoned work is still on the device', () => {
    const message = queueMessage({ pending: 0, inFlight: 0, failed: 0, abandoned: 1, settled: false }, true)!;
    expect(message.body).toMatch(/still saved on this device/i);
  });

  it('uses singular wording for one item', () => {
    const message = queueMessage({ pending: 0, inFlight: 0, failed: 0, abandoned: 1, settled: false }, true)!;
    expect(message.title).toMatch(/1 item needs another look/i);
  });
});
