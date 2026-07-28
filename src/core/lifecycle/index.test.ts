import { SCREENSHOT_STATES } from '../types';
import {
  ACTIONABLE_STATES,
  backoffDelayMs,
  canTransition,
  initialLifecycle,
  InvalidTransitionError,
  isAutomaticRetryExhausted,
  MAX_AUTOMATIC_RETRIES,
  retry,
  STATE_LABELS,
  transition,
  TRANSITIONS,
} from './index';

const NOW = '2026-05-17T13:00:00.000Z';

describe('transition table', () => {
  it('covers every state', () => {
    for (const state of SCREENSHOT_STATES) {
      expect(TRANSITIONS[state]).toBeDefined();
      expect(STATE_LABELS[state]).toBeTruthy();
    }
  });

  it('makes `deleted` terminal', () => {
    expect(TRANSITIONS.deleted).toEqual([]);
  });

  it('allows every non-deleted state to reach `deleted`', () => {
    for (const state of SCREENSHOT_STATES) {
      if (state === 'deleted') continue;
      expect(TRANSITIONS[state]).toContain('deleted');
    }
  });

  it('lets a failure recover to every stage it could have failed at', () => {
    expect(TRANSITIONS.failed).toEqual(
      expect.arrayContaining(['selected', 'processing_local', 'ready_for_upload', 'processing_cloud']),
    );
  });

  it('allows the on-device-only path to skip cloud processing', () => {
    expect(canTransition('ready_for_upload', 'needs_confirmation')).toBe(true);
  });

  it('never uses a state name in a user-facing label', () => {
    for (const label of Object.values(STATE_LABELS)) {
      expect(label).not.toMatch(/_/);
    }
  });
});

describe('transition', () => {
  it('moves through the happy path', () => {
    let lc = initialLifecycle(NOW);
    lc = transition(lc, 'processing_local', { now: NOW });
    lc = transition(lc, 'redaction_review', { now: NOW });
    lc = transition(lc, 'ready_for_upload', { now: NOW });
    lc = transition(lc, 'processing_cloud', { now: NOW, idempotencyKey: 'k1' });
    lc = transition(lc, 'needs_confirmation', { now: NOW });
    lc = transition(lc, 'matched', { now: NOW });
    expect(lc.state).toBe('matched');
  });

  it('rejects an illegal move', () => {
    const lc = initialLifecycle(NOW);
    expect(() => transition(lc, 'matched')).toThrow(InvalidTransitionError);
  });

  it('appends to history and never rewrites it', () => {
    let lc = initialLifecycle(NOW);
    const originalLength = lc.history.length;
    lc = transition(lc, 'processing_local', { now: NOW, reason: 'started' });
    expect(lc.history).toHaveLength(originalLength + 1);
    expect(lc.history[originalLength]).toMatchObject({ from: 'selected', to: 'processing_local', reason: 'started' });
    // The earlier record is untouched.
    expect(lc.history[0].to).toBe('selected');
  });

  it('returns a new object rather than mutating', () => {
    const lc = initialLifecycle(NOW);
    const next = transition(lc, 'processing_local', { now: NOW });
    expect(lc.state).toBe('selected');
    expect(next).not.toBe(lc);
  });
});

describe('idempotency', () => {
  it('ignores a repeated transition with the same key', () => {
    let lc = initialLifecycle(NOW);
    lc = transition(lc, 'processing_local', { now: NOW });
    lc = transition(lc, 'redaction_review', { now: NOW });
    lc = transition(lc, 'ready_for_upload', { now: NOW });

    const first = transition(lc, 'processing_cloud', { now: NOW, idempotencyKey: 'job-1' });
    const repeat = transition(first, 'processing_cloud', { now: NOW, idempotencyKey: 'job-1' });

    // Second call is a no-op, so no duplicate job is created.
    expect(repeat).toBe(first);
    expect(repeat.history.filter((h) => h.idempotencyKey === 'job-1')).toHaveLength(1);
  });

  it('allows a genuinely new job with a different key', () => {
    let lc = initialLifecycle(NOW);
    lc = transition(lc, 'processing_local', { now: NOW });
    lc = transition(lc, 'redaction_review', { now: NOW });
    lc = transition(lc, 'ready_for_upload', { now: NOW });
    const a = transition(lc, 'processing_cloud', { now: NOW, idempotencyKey: 'job-1' });
    const back = transition(a, 'failed', { now: NOW, error: { code: 'timeout', message: 'x', recoverable: true } });
    const b = transition(back, 'processing_cloud', { now: NOW, idempotencyKey: 'job-2' });
    expect(b.state).toBe('processing_cloud');
  });
});

describe('failure and retry', () => {
  const failed = () => {
    let lc = initialLifecycle(NOW);
    lc = transition(lc, 'processing_local', { now: NOW });
    return transition(lc, 'failed', {
      now: NOW,
      error: { code: 'ocr_failed', message: 'OCR crashed', recoverable: true },
    });
  };

  it('records the error and increments the attempt count', () => {
    const lc = failed();
    expect(lc.state).toBe('failed');
    expect(lc.attemptCount).toBe(1);
    expect(lc.lastError?.code).toBe('ocr_failed');
  });

  it('retries a recoverable failure', () => {
    const next = retry(failed(), { now: NOW });
    expect(next?.state).toBe('processing_local');
    expect(next?.lastError).toBeUndefined();
  });

  it('refuses to retry an unrecoverable failure', () => {
    let lc = initialLifecycle(NOW);
    lc = transition(lc, 'processing_local', { now: NOW });
    lc = transition(lc, 'failed', {
      now: NOW,
      error: { code: 'source_image_deleted', message: 'gone', recoverable: false },
    });
    expect(retry(lc, { now: NOW })).toBeNull();
  });

  it('refuses to retry a state that has not failed', () => {
    expect(retry(initialLifecycle(NOW))).toBeNull();
  });

  it('preserves the full history across a failure and retry', () => {
    const lc = retry(failed(), { now: NOW })!;
    expect(lc.history.map((h) => h.to)).toEqual([
      'selected', 'processing_local', 'failed', 'processing_local',
    ]);
  });

  it('resets the attempt count on success', () => {
    let lc = retry(failed(), { now: NOW })!;
    lc = transition(lc, 'redaction_review', { now: NOW });
    lc = transition(lc, 'ready_for_upload', { now: NOW });
    lc = transition(lc, 'needs_confirmation', { now: NOW });
    expect(lc.attemptCount).toBe(0);
  });

  it('reports when the automatic retry budget is exhausted', () => {
    let lc = failed();
    expect(isAutomaticRetryExhausted(lc)).toBe(false);
    for (let i = 1; i < MAX_AUTOMATIC_RETRIES; i++) {
      lc = retry(lc, { now: NOW })!;
      lc = transition(lc, 'failed', { now: NOW, error: { code: 'x', message: 'y', recoverable: true } });
    }
    expect(isAutomaticRetryExhausted(lc)).toBe(true);
  });
});

describe('backoffDelayMs', () => {
  it('grows exponentially', () => {
    const fixed = () => 1;
    expect(backoffDelayMs(0, fixed)).toBeLessThan(backoffDelayMs(1, fixed));
    expect(backoffDelayMs(1, fixed)).toBeLessThan(backoffDelayMs(3, fixed));
  });

  it('caps at one minute', () => {
    expect(backoffDelayMs(20, () => 1)).toBeLessThanOrEqual(60_000);
  });

  it('applies jitter within 50-100% of the base', () => {
    expect(backoffDelayMs(3, () => 0)).toBe(4000);
    expect(backoffDelayMs(3, () => 1)).toBe(8000);
  });
});

describe('ACTIONABLE_STATES', () => {
  it('lists exactly the states that owe the user something', () => {
    expect(ACTIONABLE_STATES).toEqual(['redaction_review', 'needs_confirmation', 'unmatched', 'failed']);
  });

  it('does not include in-flight or terminal states', () => {
    for (const state of ['processing_local', 'processing_cloud', 'matched', 'deleted'] as const) {
      expect(ACTIONABLE_STATES).not.toContain(state);
    }
  });
});
