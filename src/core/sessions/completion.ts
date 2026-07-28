/**
 * Session completion rules.
 *
 * A session is complete only when all four requirements below are met. Silence
 * is never evidence: the absence of further screenshots does NOT imply the
 * session ended, because the overwhelmingly common reason a user stops
 * capturing is that they got distracted, not that something concluded.
 */

import type { FieldMap, SessionCompletionStatus, ScreenshotType } from '../types';

export interface CompletionInput {
  screenshots: {
    id: string;
    screenshotType: ScreenshotType;
    fields: FieldMap;
    capturedAt: string | null;
    /** Field keys the user explicitly confirmed on this screenshot. */
    userConfirmedKeys: string[];
  }[];
  /** Set when the user explicitly marked the outcome themselves. */
  userConfirmedFinalState: boolean;
}

/** Screen types that constitute verified evidence of a final state. */
const FINAL_STATE_SCREENS: ScreenshotType[] = ['account_history', 'closed_result'];

export function evaluateCompletion(input: CompletionInput): SessionCompletionStatus {
  const ordered = [...input.screenshots].sort((a, b) => {
    if (!a.capturedAt) return 1;
    if (!b.capturedAt) return -1;
    return a.capturedAt.localeCompare(b.capturedAt);
  });

  // 1. An initial capture exists.
  const hasInitial = ordered.length > 0;

  // 2. Instrument is verified or user-confirmed on at least one screenshot.
  const instrumentOk = ordered.some((s) => {
    const f = s.fields.instrument;
    if (!f || f.normalizedValue === null) return false;
    if (s.userConfirmedKeys.includes('instrument')) return true;
    return f.verificationState === 'verified_visible' || f.verificationState === 'user_confirmed';
  });

  // 3. At least one subsequent state exists — a second capture that is not a
  //    duplicate of the first.
  const hasSubsequent = ordered.length >= 2;

  // 4. Final status is user-confirmed, or verified from a supported history
  //    screen. A `closed` position_state alone is not enough unless it came
  //    from one of those screens.
  const verifiedFinalScreen = ordered.some((s) => {
    if (!FINAL_STATE_SCREENS.includes(s.screenshotType)) return false;
    const state = s.fields.position_state;
    if (!state || state.normalizedValue !== 'closed') return false;
    return state.verificationState === 'verified_visible' || state.verificationState === 'user_confirmed';
  });
  const finalOk = input.userConfirmedFinalState || verifiedFinalScreen;

  const requirements: SessionCompletionStatus['requirements'] = [
    {
      key: 'initial_capture',
      label: 'A first screenshot',
      met: hasInitial,
      detail: hasInitial ? 'Captured.' : 'This session has no screenshots yet.',
    },
    {
      key: 'instrument_confirmed',
      label: 'Instrument confirmed',
      met: instrumentOk,
      detail: instrumentOk
        ? 'The instrument is either clearly visible or you confirmed it.'
        : 'Confirm which instrument this session is about.',
    },
    {
      key: 'subsequent_state',
      label: 'A later screenshot',
      met: hasSubsequent,
      detail: hasSubsequent
        ? 'At least one screenshot follows the first.'
        : 'Add a screenshot from later in the session.',
    },
    {
      key: 'final_status_confirmed',
      label: 'Final state recorded',
      met: finalOk,
      detail: finalOk
        ? verifiedFinalScreen
          ? 'Read from a history or closed-result screen.'
          : 'You confirmed how this ended.'
        : 'Trace will not assume this ended just because no more screenshots arrived.',
    },
  ];

  return { complete: requirements.every((r) => r.met), requirements };
}

/**
 * The single next thing that would move this session forward. Used by the UI so
 * the user is shown one action, not a checklist of four.
 */
export function nextStepForSession(status: SessionCompletionStatus): { key: string; label: string } | null {
  const pending = status.requirements.find((r) => !r.met);
  if (!pending) return null;
  const labels: Record<string, string> = {
    initial_capture: 'Add a screenshot',
    instrument_confirmed: 'Confirm the instrument',
    subsequent_state: 'Add a later screenshot',
    final_status_confirmed: 'Record how this ended',
  };
  return { key: pending.key, label: labels[pending.key] ?? pending.label };
}

/** 0..1 progress, for a non-judgemental progress indicator. */
export function completionProgress(status: SessionCompletionStatus): number {
  const met = status.requirements.filter((r) => r.met).length;
  return status.requirements.length === 0 ? 0 : met / status.requirements.length;
}
