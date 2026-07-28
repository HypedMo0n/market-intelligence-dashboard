/**
 * Offline work queue.
 *
 * Trace must be fully usable with no connection: select a screenshot, run OCR,
 * redact, create a draft. Only the upload and the cloud extraction need the
 * network, and those are deferred.
 *
 * The queue is pure logic — persistence and encryption live in
 * `src/services/queue`. Keeping the ordering, retry and de-duplication rules
 * here means they can be exhaustively tested without a device.
 *
 * The property that matters most: **synchronising twice must not create two of
 * anything.** Every item carries an idempotency key derived from its content,
 * and the server enforces uniqueness on it as well.
 */

export type QueueOperation =
  | 'upload_derivative'
  | 'create_screenshot'
  | 'submit_extraction'
  | 'save_correction'
  | 'confirm_match'
  | 'create_session'
  | 'save_voice_note'
  | 'record_consent';

export type QueueItemStatus = 'pending' | 'in_flight' | 'succeeded' | 'failed' | 'abandoned';

export interface QueueItem {
  id: string;
  operation: QueueOperation;
  /** Stable across retries. The server de-duplicates on this. */
  idempotencyKey: string;
  payload: Record<string, unknown>;
  status: QueueItemStatus;
  attempts: number;
  createdAt: string;
  /** Earliest time this may be retried, for backoff. */
  nextAttemptAt: string;
  lastError?: { code: string; message: string; retryable: boolean };
  /** Ids of items that must succeed first. */
  dependsOn: string[];
}

/**
 * Operations must run in this order when several are queued for the same
 * screenshot: a correction referencing a screenshot that has not been created
 * yet would fail forever.
 */
const OPERATION_ORDER: Record<QueueOperation, number> = {
  record_consent: 0,
  create_screenshot: 1,
  upload_derivative: 2,
  submit_extraction: 3,
  create_session: 4,
  save_correction: 5,
  confirm_match: 6,
  save_voice_note: 7,
};

export const MAX_ATTEMPTS = 6;

export interface EnqueueInput {
  id: string;
  operation: QueueOperation;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  dependsOn?: string[];
  now: string;
}

export function enqueue(queue: QueueItem[], input: EnqueueInput): QueueItem[] {
  // Same idempotency key = same intent. Enqueuing twice (a double tap, a retry
  // of the local write) must not produce two items.
  const existing = queue.find((item) => item.idempotencyKey === input.idempotencyKey);
  if (existing) return queue;

  return [
    ...queue,
    {
      id: input.id,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      status: 'pending',
      attempts: 0,
      createdAt: input.now,
      nextAttemptAt: input.now,
      dependsOn: input.dependsOn ?? [],
    },
  ];
}

/**
 * Items ready to send right now, in dependency-safe order.
 *
 * An item is ready when it is pending, its backoff has elapsed, and every
 * dependency has succeeded.
 */
export function readyItems(queue: QueueItem[], now: string): QueueItem[] {
  const byId = new Map(queue.map((item) => [item.id, item]));
  const nowMs = new Date(now).getTime();

  return queue
    .filter((item) => item.status === 'pending' || item.status === 'failed')
    .filter((item) => item.attempts < MAX_ATTEMPTS)
    .filter((item) => new Date(item.nextAttemptAt).getTime() <= nowMs)
    .filter((item) =>
      item.dependsOn.every((depId) => {
        const dep = byId.get(depId);
        // A dependency that is gone was already completed and pruned.
        return !dep || dep.status === 'succeeded';
      }),
    )
    .sort((a, b) => {
      const order = OPERATION_ORDER[a.operation] - OPERATION_ORDER[b.operation];
      if (order !== 0) return order;
      const created = a.createdAt.localeCompare(b.createdAt);
      if (created !== 0) return created;
      return a.id.localeCompare(b.id);
    });
}

export function markInFlight(queue: QueueItem[], id: string): QueueItem[] {
  return queue.map((item) =>
    item.id === id ? { ...item, status: 'in_flight' as const, attempts: item.attempts + 1 } : item,
  );
}

export function markSucceeded(queue: QueueItem[], id: string): QueueItem[] {
  return queue.map((item) =>
    item.id === id ? { ...item, status: 'succeeded' as const, lastError: undefined } : item,
  );
}

export interface FailureInput {
  code: string;
  message: string;
  retryable: boolean;
  now: string;
  random?: () => number;
}

export function markFailed(queue: QueueItem[], id: string, failure: FailureInput): QueueItem[] {
  return queue.map((item) => {
    if (item.id !== id) return item;

    // A non-retryable failure is abandoned immediately rather than burning
    // through six attempts to reach the same answer.
    if (!failure.retryable) {
      return {
        ...item,
        status: 'abandoned' as const,
        lastError: { code: failure.code, message: failure.message, retryable: false },
      };
    }

    if (item.attempts >= MAX_ATTEMPTS) {
      return {
        ...item,
        status: 'abandoned' as const,
        lastError: { code: failure.code, message: failure.message, retryable: true },
      };
    }

    const delay = backoffMs(item.attempts, failure.random);
    return {
      ...item,
      status: 'failed' as const,
      nextAttemptAt: new Date(new Date(failure.now).getTime() + delay).toISOString(),
      lastError: { code: failure.code, message: failure.message, retryable: true },
    };
  });
}

/** Exponential backoff with jitter, capped at five minutes. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(2 ** attempt * 1000, 300_000);
  return Math.round(base * (0.5 + random() * 0.5));
}

/** Drop succeeded items so the on-device queue does not grow without bound. */
export function prune(queue: QueueItem[]): QueueItem[] {
  const succeeded = new Set(queue.filter((i) => i.status === 'succeeded').map((i) => i.id));
  return queue
    .filter((item) => item.status !== 'succeeded')
    .map((item) => ({ ...item, dependsOn: item.dependsOn.filter((d) => !succeeded.has(d)) }));
}

export interface QueueSummary {
  pending: number;
  inFlight: number;
  failed: number;
  abandoned: number;
  /** True when there is nothing left that could still succeed. */
  settled: boolean;
}

export function summarise(queue: QueueItem[]): QueueSummary {
  const count = (status: QueueItemStatus) => queue.filter((i) => i.status === status).length;
  const summary = {
    pending: count('pending'),
    inFlight: count('in_flight'),
    failed: count('failed'),
    abandoned: count('abandoned'),
  };
  return { ...summary, settled: summary.pending + summary.inFlight + summary.failed === 0 };
}

/**
 * Plain-language status for the UI.
 *
 * Never blames the user, never says "error", and always names the safe next
 * action — someone who just lost signal mid-capture needs reassurance that
 * their work is safe, not a red banner.
 */
export function queueMessage(summary: QueueSummary, online: boolean): { title: string; body: string } | null {
  if (summary.settled && summary.abandoned === 0) return null;

  if (summary.abandoned > 0) {
    return {
      title: `${summary.abandoned} item${summary.abandoned === 1 ? '' : 's'} need${summary.abandoned === 1 ? 's' : ''} another look`,
      body: 'Everything is still saved on this device. Open the item to try again or remove it.',
    };
  }

  if (!online) {
    const waiting = summary.pending + summary.failed + summary.inFlight;
    return {
      title: 'Saved on this device',
      body: `${waiting} item${waiting === 1 ? '' : 's'} will finish syncing when you are back online. Nothing is lost.`,
    };
  }

  return { title: 'Finishing up', body: 'Syncing the last few items.' };
}
