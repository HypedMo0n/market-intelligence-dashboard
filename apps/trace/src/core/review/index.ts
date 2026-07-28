/**
 * Process observations and the weekly review.
 *
 * Everything here is a count derived from the user's own confirmed records.
 * Explicitly out of scope, permanently:
 *   - profit, loss, or any outcome-based score
 *   - psychological characterisation
 *   - predictions
 *   - streaks, leaderboards, or anything that punishes a gap
 *
 * That last exclusion matters especially for the users Trace is designed for.
 * A streak counter turns a missed week into evidence of failure, which is the
 * fastest way to make someone abandon a journal.
 */

import type { FieldKey, ScreenshotType } from '../types';
import { FIELD_LABELS } from '../sessions/timeline';
import { startOfIsoWeek } from '../normalize/time';

export interface ReviewInput {
  sessions: {
    id: string;
    createdAt: string;
    complete: boolean;
    reviewedAt: string | null;
    /** ISO timestamp of the earliest screenshot that recorded a plan. */
    planCapturedAt: string | null;
    /** ISO timestamp of the latest screenshot in the session. */
    lastCapturedAt: string | null;
    screenshotCount: number;
    /** Whether a final state was verified or user-confirmed. */
    finalStateRecorded: boolean;
  }[];
  screenshots: {
    id: string;
    createdAt: string;
    screenshotType: ScreenshotType;
    /** Field keys that ended up missing after all confirmation. */
    missingFieldKeys: FieldKey[];
    /** Number of manual corrections the user made on this screenshot. */
    correctionCount: number;
  }[];
  /** Changes the user made to their own declared rules. */
  ruleChanges: { ruleId: string; changedAt: string }[];
}

export interface Observation {
  id: string;
  /** Plain sentence. Descriptive only. */
  text: string;
  /** The numbers this is derived from, shown alongside so it is checkable. */
  basis: string;
}

export interface ProcessMetrics {
  totalSessions: number;
  completeSessions: number;
  incompleteSessions: number;
  sessionsWithPlanBeforeLaterCapture: number;
  sessionsWithPlanAfterLaterCapture: number;
  reviewedSessions: number;
  reviewRate: number;
  totalScreenshots: number;
  totalCorrections: number;
  correctionsPerScreenshot: number;
  mostCommonMissingField: { key: FieldKey; label: string; count: number } | null;
  missingFieldCounts: { key: FieldKey; label: string; count: number }[];
  ruleChangeCount: number;
  /** Review rate among complete sessions vs incomplete ones. */
  reviewConsistency: { completeReviewed: number; incompleteReviewed: number };
}

export function computeMetrics(input: ReviewInput): ProcessMetrics {
  const totalSessions = input.sessions.length;
  const complete = input.sessions.filter((s) => s.complete);
  const incomplete = input.sessions.filter((s) => !s.complete);

  // "Plan captured before a later screenshot" is a factual ordering check on
  // timestamps, not a judgement about planning quality.
  let planBefore = 0;
  let planAfter = 0;
  for (const s of input.sessions) {
    if (!s.planCapturedAt || !s.lastCapturedAt || s.screenshotCount < 2) continue;
    if (s.planCapturedAt < s.lastCapturedAt) planBefore++;
    else planAfter++;
  }

  const reviewed = input.sessions.filter((s) => s.reviewedAt !== null);
  const missingCounts = new Map<FieldKey, number>();
  for (const shot of input.screenshots) {
    for (const key of shot.missingFieldKeys) {
      missingCounts.set(key, (missingCounts.get(key) ?? 0) + 1);
    }
  }
  const missingFieldCounts = [...missingCounts.entries()]
    .map(([key, count]) => ({ key, label: FIELD_LABELS[key], count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  const totalCorrections = input.screenshots.reduce((s, x) => s + x.correctionCount, 0);

  return {
    totalSessions,
    completeSessions: complete.length,
    incompleteSessions: incomplete.length,
    sessionsWithPlanBeforeLaterCapture: planBefore,
    sessionsWithPlanAfterLaterCapture: planAfter,
    reviewedSessions: reviewed.length,
    reviewRate: totalSessions === 0 ? 0 : reviewed.length / totalSessions,
    totalScreenshots: input.screenshots.length,
    totalCorrections,
    correctionsPerScreenshot:
      input.screenshots.length === 0 ? 0 : totalCorrections / input.screenshots.length,
    mostCommonMissingField: missingFieldCounts[0] ?? null,
    missingFieldCounts,
    ruleChangeCount: input.ruleChanges.length,
    reviewConsistency: {
      completeReviewed: complete.filter((s) => s.reviewedAt !== null).length,
      incompleteReviewed: incomplete.filter((s) => s.reviewedAt !== null).length,
    },
  };
}

/**
 * Turn metrics into observations. Every observation must be supported by a
 * count that is shown next to it — if we cannot state the basis, we do not
 * make the observation.
 */
export function buildObservations(metrics: ProcessMetrics): Observation[] {
  const out: Observation[] = [];

  if (metrics.totalSessions >= 3) {
    out.push({
      id: 'completion',
      text: `${metrics.completeSessions} of your ${metrics.totalSessions} sessions have a recorded final state.`,
      basis: `${metrics.completeSessions} complete, ${metrics.incompleteSessions} still open.`,
    });
  }

  if (metrics.mostCommonMissingField && metrics.mostCommonMissingField.count >= 3) {
    out.push({
      id: 'missing_field',
      text: `"${metrics.mostCommonMissingField.label}" is the field most often not visible in your screenshots.`,
      basis: `Missing on ${metrics.mostCommonMissingField.count} of ${metrics.totalScreenshots} screenshots.`,
    });
  }

  if (metrics.sessionsWithPlanBeforeLaterCapture + metrics.sessionsWithPlanAfterLaterCapture >= 3) {
    out.push({
      id: 'capture_order',
      text: `${metrics.sessionsWithPlanBeforeLaterCapture} of your multi-screenshot sessions start with a capture taken before the later ones.`,
      basis: `${metrics.sessionsWithPlanBeforeLaterCapture} before, ${metrics.sessionsWithPlanAfterLaterCapture} not.`,
    });
  }

  if (metrics.totalSessions >= 4) {
    const pct = Math.round(metrics.reviewRate * 100);
    out.push({
      id: 'review_rate',
      text: `You have reviewed ${pct}% of your sessions.`,
      basis: `${metrics.reviewedSessions} reviewed of ${metrics.totalSessions}.`,
    });
  }

  const { completeReviewed, incompleteReviewed } = metrics.reviewConsistency;
  if (completeReviewed + incompleteReviewed >= 4) {
    out.push({
      id: 'review_consistency',
      text: `You reviewed ${completeReviewed} sessions that have a final state and ${incompleteReviewed} that do not.`,
      basis: 'Counted across every session, regardless of how it ended.',
    });
  }

  if (metrics.totalScreenshots >= 5) {
    out.push({
      id: 'corrections',
      text: `You corrected an average of ${metrics.correctionsPerScreenshot.toFixed(1)} fields per screenshot.`,
      basis: `${metrics.totalCorrections} corrections across ${metrics.totalScreenshots} screenshots.`,
    });
  }

  if (metrics.ruleChangeCount >= 2) {
    out.push({
      id: 'rule_changes',
      text: `You changed your own declared rules ${metrics.ruleChangeCount} times.`,
      basis: 'Counted from your rule edit history.',
    });
  }

  return out;
}

/**
 * Reflective questions. Open, non-leading, and never about outcomes. Chosen
 * deterministically from the metrics so the same week always produces the same
 * question — a stable review is easier to return to.
 */
export function reflectiveQuestion(metrics: ProcessMetrics): string {
  if (metrics.incompleteSessions > metrics.completeSessions) {
    return 'What usually gets in the way of capturing the end of a session?';
  }
  if (metrics.mostCommonMissingField) {
    return `When "${metrics.mostCommonMissingField.label}" is not on screen, what were you paying attention to instead?`;
  }
  if (metrics.reviewRate < 0.5 && metrics.totalSessions >= 4) {
    return 'What would make it easier to come back to a session after you record it?';
  }
  return 'Looking at this week, what do you notice about how you recorded things?';
}

export interface WeeklyReview {
  weekStart: string;
  weekEnd: string;
  capturesProcessed: number;
  completeSessions: number;
  incompleteSessions: number;
  correctionsRequired: number;
  mostCommonMissingField: { key: FieldKey; label: string; count: number } | null;
  observation: Observation | null;
  question: string;
  /** Empty when there was not enough activity to say anything honest. */
  hasEnoughData: boolean;
}

/** Minimum activity before a weekly review says anything at all. */
export const MIN_WEEKLY_CAPTURES = 2;

/**
 * Build the weekly review for the ISO week containing `reference`.
 */
export function buildWeeklyReview(
  input: ReviewInput,
  reference: Date,
  timezone: string,
): WeeklyReview {
  const start = startOfIsoWeek(reference, timezone);
  const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000);
  const inWeek = (iso: string) => {
    const t = new Date(iso).getTime();
    return t >= start.getTime() && t < end.getTime();
  };

  const weekScreenshots = input.screenshots.filter((s) => inWeek(s.createdAt));
  const weekSessions = input.sessions.filter((s) => inWeek(s.createdAt));
  const weekRuleChanges = input.ruleChanges.filter((r) => inWeek(r.changedAt));

  const metrics = computeMetrics({
    sessions: weekSessions,
    screenshots: weekScreenshots,
    ruleChanges: weekRuleChanges,
  });

  const observations = buildObservations(metrics);
  const hasEnoughData = weekScreenshots.length >= MIN_WEEKLY_CAPTURES;

  return {
    weekStart: start.toISOString(),
    weekEnd: end.toISOString(),
    capturesProcessed: weekScreenshots.length,
    completeSessions: metrics.completeSessions,
    incompleteSessions: metrics.incompleteSessions,
    correctionsRequired: metrics.totalCorrections,
    mostCommonMissingField: metrics.mostCommonMissingField,
    // Exactly one observation, per the product spec — a wall of stats is the
    // opposite of what a weekly review is for.
    observation: hasEnoughData ? (observations[0] ?? null) : null,
    question: reflectiveQuestion(metrics),
    hasEnoughData,
  };
}
