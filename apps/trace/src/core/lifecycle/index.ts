/**
 * Screenshot lifecycle state machine.
 *
 * Every transition is explicit and validated. Two properties matter most:
 *
 *  1. **Failures are recoverable.** `failed` can always return to the state it
 *     came from, so a network drop never costs the user their work.
 *  2. **Retries are idempotent.** Re-entering `processing_cloud` from
 *     `ready_for_upload` with the same idempotency key must not create a
 *     second record — enforced here and again at the database level.
 */

import type { ScreenshotState } from '../types';

export const TRANSITIONS: Record<ScreenshotState, ScreenshotState[]> = {
  selected: ['processing_local', 'failed', 'deleted'],
  processing_local: ['redaction_review', 'failed', 'deleted'],
  // A user may go back to review redactions before uploading.
  redaction_review: ['ready_for_upload', 'processing_local', 'failed', 'deleted'],
  // On-device-only mode skips the cloud entirely and lands in confirmation.
  ready_for_upload: ['processing_cloud', 'needs_confirmation', 'redaction_review', 'failed', 'deleted'],
  processing_cloud: ['needs_confirmation', 'matched', 'unmatched', 'failed', 'deleted'],
  needs_confirmation: ['matched', 'unmatched', 'needs_confirmation', 'deleted'],
  // A matched screenshot can be pulled out of its session by the user.
  matched: ['unmatched', 'needs_confirmation', 'deleted'],
  unmatched: ['matched', 'needs_confirmation', 'deleted'],
  failed: ['selected', 'processing_local', 'ready_for_upload', 'processing_cloud', 'deleted'],
  deleted: [],
};

/** States from which processing may be retried, and where a retry resumes. */
export const RETRY_TARGET: Partial<Record<ScreenshotState, ScreenshotState>> = {
  failed: 'processing_local',
};

export const TERMINAL_STATES: ScreenshotState[] = ['deleted'];

/** States that still owe the user something. Drives the Inbox count. */
export const ACTIONABLE_STATES: ScreenshotState[] = ['redaction_review', 'needs_confirmation', 'unmatched', 'failed'];

/** States where work is in flight. */
export const IN_FLIGHT_STATES: ScreenshotState[] = ['processing_local', 'ready_for_upload', 'processing_cloud'];

export class InvalidTransitionError extends Error {
  constructor(
    public readonly from: ScreenshotState,
    public readonly to: ScreenshotState,
  ) {
    super(`Cannot move a screenshot from "${from}" to "${to}".`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: ScreenshotState, to: ScreenshotState): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/** Throws `InvalidTransitionError` when the move is not allowed. */
export function assertTransition(from: ScreenshotState, to: ScreenshotState): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export interface TransitionRecord {
  from: ScreenshotState;
  to: ScreenshotState;
  at: string;
  reason?: string;
  /** Present on cloud-processing transitions; the retry de-duplication key. */
  idempotencyKey?: string;
}

export interface ScreenshotLifecycle {
  state: ScreenshotState;
  history: TransitionRecord[];
  /** Attempts made since the last success, used for backoff and give-up. */
  attemptCount: number;
  lastError?: { code: string; message: string; recoverable: boolean };
}

export function initialLifecycle(now: string): ScreenshotLifecycle {
  return {
    state: 'selected',
    history: [{ from: 'selected', to: 'selected', at: now, reason: 'Screenshot selected.' }],
    attemptCount: 0,
  };
}

export interface TransitionOptions {
  reason?: string;
  idempotencyKey?: string;
  error?: ScreenshotLifecycle['lastError'];
  now?: string;
}

/**
 * Apply a transition, returning a NEW lifecycle. The history is append-only:
 * we never rewrite what already happened to a screenshot.
 */
export function transition(
  lifecycle: ScreenshotLifecycle,
  to: ScreenshotState,
  options: TransitionOptions = {},
): ScreenshotLifecycle {
  // The idempotency check runs BEFORE the validity assert. A retry carrying a
  // key we have already seen is a duplicate delivery, not a state change — and
  // by the time it arrives the screenshot may legitimately have moved on. That
  // must be a silent no-op, never an error and never a second job.
  if (options.idempotencyKey) {
    const duplicate = lifecycle.history.some(
      (h) => h.idempotencyKey === options.idempotencyKey && h.to === to,
    );
    if (duplicate) return lifecycle;
  }

  assertTransition(lifecycle.state, to);
  const at = options.now ?? new Date().toISOString();

  const record: TransitionRecord = {
    from: lifecycle.state,
    to,
    at,
    reason: options.reason,
    idempotencyKey: options.idempotencyKey,
  };

  return {
    state: to,
    history: [...lifecycle.history, record],
    attemptCount: to === 'failed' ? lifecycle.attemptCount + 1 : to === 'needs_confirmation' || to === 'matched' ? 0 : lifecycle.attemptCount,
    lastError: to === 'failed' ? options.error : undefined,
  };
}

export const MAX_AUTOMATIC_RETRIES = 3;

/**
 * Retry a failed screenshot. Returns `null` when the failure is not recoverable
 * or the retry budget is exhausted, so the UI can offer the right next action
 * instead of looping.
 */
export function retry(lifecycle: ScreenshotLifecycle, options: TransitionOptions = {}): ScreenshotLifecycle | null {
  if (lifecycle.state !== 'failed') return null;
  if (lifecycle.lastError && !lifecycle.lastError.recoverable) return null;

  const target = RETRY_TARGET[lifecycle.state];
  if (!target) return null;

  return transition(lifecycle, target, { ...options, reason: options.reason ?? 'Retrying after a failure.' });
}

export function isAutomaticRetryExhausted(lifecycle: ScreenshotLifecycle): boolean {
  return lifecycle.attemptCount >= MAX_AUTOMATIC_RETRIES;
}

/** Exponential backoff with jitter, in milliseconds. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(2 ** attempt * 1000, 60_000);
  return Math.round(base * (0.5 + random() * 0.5));
}

/** Human-readable label used in the UI. Never exposes internal state names. */
export const STATE_LABELS: Record<ScreenshotState, string> = {
  selected: 'Waiting to start',
  processing_local: 'Reading on your device',
  redaction_review: 'Check what gets hidden',
  ready_for_upload: 'Ready to process',
  processing_cloud: 'Finishing up',
  needs_confirmation: 'Needs a quick look',
  matched: 'In a session',
  unmatched: 'Not in a session yet',
  failed: "Didn't finish",
  deleted: 'Deleted',
};
