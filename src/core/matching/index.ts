/**
 * Session matching.
 *
 * The governing rule: **a false merge is worse than leaving two screenshots
 * unmatched.** An unmatched screenshot costs one tap in the Inbox. A false
 * merge silently rewrites what the user believed they did, and they may never
 * notice.
 *
 * So the algorithm is asymmetric: evidence *for* accumulates slowly, evidence
 * *against* can veto outright.
 */

import type { FieldMap, MatchAssessment, MatchReason, Platform } from '../types';
import { clamp01 } from '../normalize/fields';
import { isSameInstrument, normalizeInstrument } from '../normalize/instrument';
import { hammingDistance, PHASH_NEAR } from '../duplicates';

export interface MatchCandidate {
  id: string;
  platform: Platform;
  fields: FieldMap;
  capturedAt: string | null;
  perceptualHash: string | null;
  /**
   * Corrections the user already made on this screenshot. A user-confirmed
   * value is treated as fact and given more weight than an extracted one.
   */
  userConfirmedKeys: string[];
}

export interface SessionSummary {
  id: string;
  instrument: string | null;
  platform: Platform;
  /** Earliest and latest capture in the session. */
  firstCapturedAt: string | null;
  lastCapturedAt: string | null;
  screenshots: MatchCandidate[];
  /** Set when the user previously rejected specific screenshots for this session. */
  rejectedScreenshotIds?: string[];
}

/** Auto-group only at or above this. Deliberately high. */
export const AUTO_GROUP_THRESHOLD = 0.85;
/** Below this we do not even offer the match. */
export const SUGGEST_THRESHOLD = 0.45;

/** Captures further apart than this are a different session unless evidence is strong. */
export const SESSION_WINDOW_MS = 6 * 60 * 60 * 1000; // 6 hours
/** Hard ceiling. Nothing auto-groups across more than this. */
export const SESSION_MAX_WINDOW_MS = 72 * 60 * 60 * 1000; // 3 days

function value<T = unknown>(fields: FieldMap, key: keyof FieldMap): T | null {
  const f = fields[key];
  if (!f || f.normalizedValue === null) return null;
  if (f.verificationState === 'conflicting') return null; // unresolved: not evidence
  return f.normalizedValue as T;
}

function pricesMatch(a: number, b: number): boolean {
  if (a === 0 || b === 0) return a === b;
  // 0.05% tolerance absorbs a re-render at different precision without
  // merging genuinely different levels.
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) < 0.0005;
}

function platformsCompatible(a: Platform, b: Platform): boolean {
  if (a === b) return true;
  const mt = (p: Platform) => p === 'metatrader4' || p === 'metatrader5';
  if (mt(a) && mt(b)) return true;
  // A generic/unknown capture is compatible with anything — we simply have no
  // platform evidence either way.
  if (a === 'generic' || b === 'generic' || a === 'unknown' || b === 'unknown') return true;
  return false;
}

/**
 * Assess whether `candidate` belongs to `session`.
 *
 * Returns the confidence, the reasons for, and the reasons against — all three
 * are surfaced in the UI so the user can see the reasoning, not just a verdict.
 */
export function assessMatch(candidate: MatchCandidate, session: SessionSummary): MatchAssessment {
  const reasonsFor: MatchReason[] = [];
  const reasonsAgainst: MatchReason[] = [];

  // --- Hard vetoes ----------------------------------------------------------
  if (session.rejectedScreenshotIds?.includes(candidate.id)) {
    return {
      confidence: 0,
      decision: 'no_match',
      reasonsFor: [],
      reasonsAgainst: [
        { code: 'user_rejected', detail: 'You previously said this screenshot is not part of this session.', weight: 1 },
      ],
    };
  }

  const candInstrument = value<string>(candidate.fields, 'instrument');
  if (candInstrument && session.instrument && !isSameInstrument(candInstrument, session.instrument)) {
    return {
      confidence: 0,
      decision: 'no_match',
      reasonsFor: [],
      reasonsAgainst: [
        {
          code: 'instrument_mismatch',
          detail: `This screenshot shows ${normalizeInstrument(candInstrument)?.symbol ?? candInstrument}, the session is ${session.instrument}.`,
          weight: 1,
        },
      ],
    };
  }

  if (!platformsCompatible(candidate.platform, session.platform)) {
    return {
      confidence: 0,
      decision: 'no_match',
      reasonsFor: [],
      reasonsAgainst: [
        {
          code: 'platform_mismatch',
          detail: 'This screenshot is from a different platform than the rest of the session.',
          weight: 1,
        },
      ],
    };
  }

  // --- Time proximity -------------------------------------------------------
  let timeDeltaMs: number | null = null;
  if (candidate.capturedAt && session.lastCapturedAt && session.firstCapturedAt) {
    const t = new Date(candidate.capturedAt).getTime();
    const first = new Date(session.firstCapturedAt).getTime();
    const last = new Date(session.lastCapturedAt).getTime();
    timeDeltaMs = t < first ? first - t : t > last ? t - last : 0;

    if (timeDeltaMs > SESSION_MAX_WINDOW_MS) {
      return {
        confidence: 0,
        decision: 'no_match',
        reasonsFor: [],
        reasonsAgainst: [
          {
            code: 'outside_max_window',
            detail: 'Captured more than three days from the rest of the session.',
            weight: 1,
          },
        ],
      };
    }
  }

  // --- Positive evidence ----------------------------------------------------
  let score = 0;

  if (candInstrument && session.instrument && isSameInstrument(candInstrument, session.instrument)) {
    const confirmed = candidate.userConfirmedKeys.includes('instrument');
    const weight = confirmed ? 0.4 : 0.32;
    score += weight;
    reasonsFor.push({
      code: 'same_instrument',
      detail: confirmed
        ? `You confirmed this screenshot is ${session.instrument}.`
        : `Same instrument (${session.instrument}).`,
      weight,
    });
  } else if (!candInstrument) {
    reasonsAgainst.push({
      code: 'instrument_unknown',
      detail: 'No instrument was readable on this screenshot.',
      weight: 0.3,
    });
    score -= 0.3;
  }

  if (timeDeltaMs !== null) {
    if (timeDeltaMs <= 15 * 60 * 1000) {
      score += 0.25;
      reasonsFor.push({ code: 'close_in_time', detail: 'Captured within 15 minutes of the session.', weight: 0.25 });
    } else if (timeDeltaMs <= SESSION_WINDOW_MS) {
      score += 0.12;
      reasonsFor.push({ code: 'same_window', detail: 'Captured within six hours of the session.', weight: 0.12 });
    } else {
      score -= 0.15;
      reasonsAgainst.push({
        code: 'far_in_time',
        detail: 'Captured more than six hours from the rest of the session.',
        weight: 0.15,
      });
    }
  } else {
    reasonsAgainst.push({
      code: 'no_capture_time',
      detail: 'No capture time is available, so timing could not be checked.',
      weight: 0.1,
    });
    score -= 0.1;
  }

  // Matching visible entry price is the single strongest non-instrument signal.
  const sessionEntries = session.screenshots
    .map((s) => value<number>(s.fields, 'entry_value'))
    .filter((n): n is number => n !== null);
  const candEntry = value<number>(candidate.fields, 'entry_value');
  if (candEntry !== null && sessionEntries.length > 0) {
    if (sessionEntries.some((e) => pricesMatch(e, candEntry))) {
      score += 0.3;
      reasonsFor.push({ code: 'same_entry', detail: 'The visible entry price matches the session.', weight: 0.3 });
    } else {
      score -= 0.35;
      reasonsAgainst.push({
        code: 'different_entry',
        detail: 'The visible entry price differs from the session.',
        weight: 0.35,
      });
    }
  }

  // Size, target and stop each corroborate more weakly.
  for (const [key, label, weight] of [
    ['size', 'position size', 0.12],
    ['target_price', 'target level', 0.12],
    ['stop_price', 'stop level', 0.12],
  ] as const) {
    const sessionValues = session.screenshots
      .map((s) => value<number>(s.fields, key))
      .filter((n): n is number => n !== null);
    const candValue = value<number>(candidate.fields, key);
    if (candValue === null || sessionValues.length === 0) continue;
    if (sessionValues.some((sv) => pricesMatch(sv, candValue))) {
      score += weight;
      reasonsFor.push({ code: `same_${key}`, detail: `The visible ${label} matches the session.`, weight });
    } else {
      score -= weight * 1.5;
      reasonsAgainst.push({
        code: `different_${key}`,
        detail: `The visible ${label} differs from the session.`,
        weight: weight * 1.5,
      });
    }
  }

  // Direction disagreement is a strong signal these are different decisions.
  const sessionDirections = new Set(
    session.screenshots.map((s) => value<string>(s.fields, 'direction')).filter(Boolean),
  );
  const candDirection = value<string>(candidate.fields, 'direction');
  if (candDirection && sessionDirections.size > 0) {
    if (sessionDirections.has(candDirection)) {
      score += 0.1;
      reasonsFor.push({ code: 'same_direction', detail: 'Same direction as the session.', weight: 0.1 });
    } else {
      score -= 0.4;
      reasonsAgainst.push({
        code: 'different_direction',
        detail: 'Opposite direction to the rest of the session.',
        weight: 0.4,
      });
    }
  }

  // Open → closed progression is expected and supports the match.
  const candState = value<string>(candidate.fields, 'position_state');
  const sessionStates = new Set(
    session.screenshots.map((s) => value<string>(s.fields, 'position_state')).filter(Boolean),
  );
  if (candState && sessionStates.size > 0) {
    if (candState === 'closed' && sessionStates.has('open')) {
      score += 0.1;
      reasonsFor.push({
        code: 'state_progression',
        detail: 'This screenshot shows a closed state following an open one.',
        weight: 0.1,
      });
    } else if (candState === 'open' && sessionStates.has('closed') && timeDeltaMs !== null && timeDeltaMs > 0) {
      score -= 0.15;
      reasonsAgainst.push({
        code: 'state_regression',
        detail: 'This shows an open position after the session already closed.',
        weight: 0.15,
      });
    }
  }

  // Visual similarity: same screen, small change (price ticked). Supportive but
  // never sufficient — two different sessions on the same chart look alike.
  const distances = session.screenshots
    .map((s) => hammingDistance(candidate.perceptualHash, s.perceptualHash))
    .filter((d): d is number => d !== null);
  if (distances.length > 0) {
    const min = Math.min(...distances);
    if (min <= PHASH_NEAR) {
      score += 0.08;
      reasonsFor.push({ code: 'visually_similar', detail: 'The screen layout closely matches the session.', weight: 0.08 });
    }
  }

  const confidence = clamp01(score);

  // --- Decision -------------------------------------------------------------
  // Any reason against with weight >= 0.3 blocks auto-grouping outright, no
  // matter how high the score climbed.
  const hasStrongObjection = reasonsAgainst.some((r) => r.weight >= 0.3);

  let decision: MatchAssessment['decision'];
  if (confidence >= AUTO_GROUP_THRESHOLD && !hasStrongObjection) {
    decision = 'auto_group';
  } else if (confidence >= SUGGEST_THRESHOLD) {
    decision = 'needs_confirmation';
  } else {
    decision = 'no_match';
  }

  return { confidence, decision, reasonsFor, reasonsAgainst };
}

export interface MatchProposal {
  sessionId: string;
  assessment: MatchAssessment;
}

/**
 * Find the best session for a candidate across all open sessions.
 *
 * When two sessions score similarly, neither is auto-selected — an ambiguous
 * best match is downgraded to `needs_confirmation` so the user decides.
 */
export function proposeMatch(
  candidate: MatchCandidate,
  sessions: SessionSummary[],
): MatchProposal | null {
  const scored = sessions
    .map((session) => ({ sessionId: session.id, assessment: assessMatch(candidate, session) }))
    .filter((p) => p.assessment.decision !== 'no_match')
    .sort((a, b) => b.assessment.confidence - a.assessment.confidence);

  if (scored.length === 0) return null;

  const best = scored[0];
  const runnerUp = scored[1];

  if (
    best.assessment.decision === 'auto_group' &&
    runnerUp &&
    best.assessment.confidence - runnerUp.assessment.confidence < 0.15
  ) {
    return {
      sessionId: best.sessionId,
      assessment: {
        ...best.assessment,
        decision: 'needs_confirmation',
        reasonsAgainst: [
          ...best.assessment.reasonsAgainst,
          {
            code: 'ambiguous_between_sessions',
            detail: 'Another session matches almost as well, so Trace did not choose for you.',
            weight: 0.2,
          },
        ],
      },
    };
  }

  return best;
}

/**
 * Build a session summary from its screenshots. Used after every mutation so
 * the summary never drifts from the underlying records.
 */
export function summariseSession(
  id: string,
  screenshots: MatchCandidate[],
  rejectedScreenshotIds: string[] = [],
): SessionSummary {
  const times = screenshots
    .map((s) => s.capturedAt)
    .filter((t): t is string => !!t)
    .sort();

  // The session instrument is the most-confirmed value, falling back to the
  // most common extracted one. Never a guess when the user has stated it.
  const confirmed = screenshots.find(
    (s) => s.userConfirmedKeys.includes('instrument') && s.fields.instrument?.normalizedValue,
  );
  let instrument = (confirmed?.fields.instrument?.normalizedValue as string | undefined) ?? null;
  if (!instrument) {
    const counts = new Map<string, number>();
    for (const s of screenshots) {
      const v = value<string>(s.fields, 'instrument');
      if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    instrument = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  const platform =
    screenshots.find((s) => s.platform !== 'generic' && s.platform !== 'unknown')?.platform ??
    screenshots[0]?.platform ??
    'unknown';

  return {
    id,
    instrument,
    platform,
    firstCapturedAt: times[0] ?? null,
    lastCapturedAt: times[times.length - 1] ?? null,
    screenshots,
    rejectedScreenshotIds,
  };
}
