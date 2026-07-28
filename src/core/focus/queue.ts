/**
 * The focus queue — Trace's answer to "I have 40 things to confirm and I am
 * never going to do that."
 *
 * Trace is built for people whose attention is expensive and unreliable. Every
 * rule here exists to protect that:
 *
 *  - **Bounded bursts.** A review session is capped by estimated seconds, not
 *    by how much work exists. You are never shown a backlog of 40.
 *  - **Quick wins first.** Items are ordered cheapest-first so momentum builds
 *    before anything hard appears.
 *  - **One question at a time.** The queue yields a single item; the UI never
 *    renders a form.
 *  - **Skip is free.** Skipping carries no penalty, no badge, no red. Skipped
 *    items go to the back, not away.
 *  - **Resumable.** The cursor is explicit state, so closing the app mid-burst
 *    loses nothing.
 *  - **Never ask twice.** A pattern the user already corrected is applied
 *    silently next time (see `rules.ts`).
 */

import type { FieldKey, FieldMap, VerificationState } from '../types';
import { CONFIRMATION_PRIORITY, OPTIONAL_FIELDS } from '../confidence';

export type FocusItemKind =
  | 'confirm_field'
  | 'resolve_conflict'
  | 'confirm_match'
  | 'review_duplicate'
  | 'retry_failed'
  | 'review_redaction';

export interface FocusItem {
  id: string;
  kind: FocusItemKind;
  screenshotId?: string;
  sessionId?: string;
  fieldKey?: FieldKey;
  /** Seconds this is expected to take. Drives burst sizing and the UI estimate. */
  estimatedSeconds: number;
  /** Lower sorts first. Computed by `scoreItem`. */
  effort: number;
  /** Short, plain-language prompt. One sentence, no jargon. */
  prompt: string;
  /** Suggested answer, when we have one worth offering. */
  suggestion?: { display: string; raw: string; normalized: unknown };
  /** True when skipping this leaves the record in a perfectly valid state. */
  optional: boolean;
}

/**
 * How long a burst may last. Chosen to sit under the point where an unfinished
 * task starts feeling like a failure rather than a pause.
 */
export const BURST_SECONDS = 120;
/** Hard cap on items regardless of estimate, so a burst is always visibly finite. */
export const BURST_MAX_ITEMS = 7;

/** Base effort by kind. Cheaper interactions come first. */
const KIND_EFFORT: Record<FocusItemKind, { effort: number; seconds: number }> = {
  // A yes/no on a suggested value: one tap.
  confirm_field: { effort: 10, seconds: 6 },
  // Approve or reject a proposed session match: one tap plus a glance.
  confirm_match: { effort: 20, seconds: 10 },
  // Duplicate: one tap, but requires comparing two thumbnails.
  review_duplicate: { effort: 25, seconds: 12 },
  // Redaction review: visual scan.
  review_redaction: { effort: 30, seconds: 15 },
  // Retry: one tap, but may fail again — mildly discouraging, so not first.
  retry_failed: { effort: 35, seconds: 5 },
  // Conflict resolution: requires actually reading two values.
  resolve_conflict: { effort: 45, seconds: 18 },
};

/**
 * Score an item. Lower is easier.
 *
 * Adjustments:
 *   - Items with a suggestion are cheaper (tap "Yes" vs type something).
 *   - Optional fields are cheaper (skipping is genuinely fine).
 *   - Required, blocking fields get a small penalty so they are not first —
 *     but a bounded one, so they still surface within the burst.
 */
export function scoreItem(item: Omit<FocusItem, 'effort' | 'estimatedSeconds'>): { effort: number; estimatedSeconds: number } {
  const base = KIND_EFFORT[item.kind];
  let effort = base.effort;
  let seconds = base.seconds;

  if (item.suggestion) {
    effort -= 4;
    seconds -= 2;
  } else if (item.kind === 'confirm_field') {
    // No suggestion means typing, which is much more expensive.
    effort += 15;
    seconds += 12;
  }

  if (item.optional) effort -= 3;
  else effort += 5;

  return { effort: Math.max(1, effort), estimatedSeconds: Math.max(3, seconds) };
}

export function makeItem(item: Omit<FocusItem, 'effort' | 'estimatedSeconds'>): FocusItem {
  return { ...item, ...scoreItem(item) };
}

export interface Burst {
  items: FocusItem[];
  /** Total estimate, shown as "about 40 seconds" before the user starts. */
  estimatedSeconds: number;
  /** How many actionable items remain after this burst. */
  remainingAfter: number;
}

/**
 * Build one bounded burst from the full backlog.
 *
 * Items the user already skipped in this cycle sort last but are not excluded —
 * skipping is a "not now", not a "never".
 */
export function buildBurst(
  backlog: FocusItem[],
  skippedIds: string[] = [],
  limits: { seconds?: number; maxItems?: number } = {},
): Burst {
  const maxSeconds = limits.seconds ?? BURST_SECONDS;
  const maxItems = limits.maxItems ?? BURST_MAX_ITEMS;
  const skipped = new Set(skippedIds);

  const sorted = [...backlog].sort((a, b) => {
    const aSkipped = skipped.has(a.id) ? 1 : 0;
    const bSkipped = skipped.has(b.id) ? 1 : 0;
    if (aSkipped !== bSkipped) return aSkipped - bSkipped;
    if (a.effort !== b.effort) return a.effort - b.effort;
    return a.id.localeCompare(b.id); // stable
  });

  const items: FocusItem[] = [];
  let seconds = 0;
  for (const item of sorted) {
    if (items.length >= maxItems) break;
    // Always take at least one item, even if it alone exceeds the budget —
    // otherwise a single expensive item could make the queue look empty.
    if (items.length > 0 && seconds + item.estimatedSeconds > maxSeconds) break;
    items.push(item);
    seconds += item.estimatedSeconds;
  }

  return { items, estimatedSeconds: seconds, remainingAfter: backlog.length - items.length };
}

export interface BurstProgress {
  index: number;
  total: number;
  completedIds: string[];
  skippedIds: string[];
}

export function initialProgress(burst: Burst): BurstProgress {
  return { index: 0, total: burst.items.length, completedIds: [], skippedIds: [] };
}

export function advance(progress: BurstProgress, outcome: 'completed' | 'skipped', itemId: string): BurstProgress {
  return {
    index: progress.index + 1,
    total: progress.total,
    completedIds: outcome === 'completed' ? [...progress.completedIds, itemId] : progress.completedIds,
    skippedIds: outcome === 'skipped' ? [...progress.skippedIds, itemId] : progress.skippedIds,
  };
}

/** Step back one item so a mis-tap is always recoverable without a dialog. */
export function undo(progress: BurstProgress, itemId: string): BurstProgress {
  return {
    index: Math.max(0, progress.index - 1),
    total: progress.total,
    completedIds: progress.completedIds.filter((id) => id !== itemId),
    skippedIds: progress.skippedIds.filter((id) => id !== itemId),
  };
}

export function isBurstFinished(progress: BurstProgress): boolean {
  return progress.index >= progress.total;
}

/**
 * The message shown when the burst ends. Never a score, never a streak, never
 * a nudge to keep going — finishing a burst is the whole success condition.
 */
export function completionMessage(progress: BurstProgress, remaining: number): { title: string; body: string } {
  if (progress.total === 0) {
    return { title: 'Nothing needs you right now', body: 'Your screenshots are organised. Come back whenever.' };
  }
  const done = progress.completedIds.length;
  if (remaining === 0) {
    return {
      title: 'All caught up',
      body: done === 1 ? 'You confirmed one thing. That is the whole list.' : `You confirmed ${done} things. That is the whole list.`,
    };
  }
  return {
    title: 'Done for now',
    body:
      remaining === 1
        ? 'One more item is waiting whenever you want it. No rush.'
        : `${remaining} more items are waiting whenever you want them. No rush.`,
  };
}

// ---------------------------------------------------------------------------
// Building the backlog from domain state
// ---------------------------------------------------------------------------

const NEEDS_ATTENTION: VerificationState[] = ['conflicting', 'inferred'];

export interface BacklogInput {
  screenshots: {
    id: string;
    fields: FieldMap;
    state: string;
    /** Field keys already answered by a learned rule — never asked again. */
    autoAppliedKeys: FieldKey[];
  }[];
  proposedMatches: { id: string; screenshotId: string; sessionId: string; instrument: string | null; confidence: number }[];
  duplicateGroups: { id: string; memberIds: string[] }[];
  failedScreenshotIds: string[];
  redactionPendingIds: string[];
}

const PROMPTS: Partial<Record<FieldKey, string>> = {
  instrument: 'Which instrument is this?',
  direction: 'Was this long or short?',
  entry_value: 'Is this the entry price?',
  current_price: 'Is this the price shown?',
  target_price: 'Is this the target shown?',
  stop_price: 'Is this the stop shown?',
  size: 'Is this the size shown?',
  timeframe: 'Is this the timeframe?',
  position_state: 'Was this open or closed?',
  displayed_pl: 'Is this the P/L shown?',
  screenshot_timestamp: 'Is this the time shown?',
  account_currency: 'Is this the account currency?',
  broker_label: 'Which broker was this?',
  platform: 'Which platform is this from?',
};

export function buildBacklog(input: BacklogInput): FocusItem[] {
  const items: FocusItem[] = [];

  for (const id of input.redactionPendingIds) {
    items.push(
      makeItem({
        id: `redaction:${id}`,
        kind: 'review_redaction',
        screenshotId: id,
        prompt: 'Check what Trace will hide before processing.',
        optional: false,
      }),
    );
  }

  for (const shot of input.screenshots) {
    for (const key of CONFIRMATION_PRIORITY) {
      if (shot.autoAppliedKeys.includes(key)) continue; // already answered by a rule
      const field = shot.fields[key];
      if (!field) continue;
      if (!NEEDS_ATTENTION.includes(field.verificationState)) continue;

      const isConflict = field.verificationState === 'conflicting';
      items.push(
        makeItem({
          id: `field:${shot.id}:${key}`,
          kind: isConflict ? 'resolve_conflict' : 'confirm_field',
          screenshotId: shot.id,
          fieldKey: key,
          prompt: PROMPTS[key] ?? `Confirm ${key.replace(/_/g, ' ')}.`,
          suggestion:
            field.normalizedValue !== null && !isConflict
              ? {
                  display: String(field.rawValue ?? field.normalizedValue),
                  raw: String(field.rawValue ?? ''),
                  normalized: field.normalizedValue,
                }
              : undefined,
          optional: OPTIONAL_FIELDS.has(key),
        }),
      );
    }
  }

  for (const match of input.proposedMatches) {
    items.push(
      makeItem({
        id: `match:${match.id}`,
        kind: 'confirm_match',
        screenshotId: match.screenshotId,
        sessionId: match.sessionId,
        prompt: match.instrument
          ? `Is this part of your ${match.instrument} session?`
          : 'Is this part of the same session?',
        optional: true,
      }),
    );
  }

  for (const group of input.duplicateGroups) {
    items.push(
      makeItem({
        id: `dup:${group.id}`,
        kind: 'review_duplicate',
        prompt: `${group.memberIds.length} screenshots look like the same image. Keep them all?`,
        optional: true,
      }),
    );
  }

  for (const id of input.failedScreenshotIds) {
    items.push(
      makeItem({
        id: `retry:${id}`,
        kind: 'retry_failed',
        screenshotId: id,
        prompt: "This screenshot didn't finish processing. Try again?",
        optional: true,
      }),
    );
  }

  return items;
}
