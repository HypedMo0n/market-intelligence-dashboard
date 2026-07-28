/**
 * Confidence scoring.
 *
 * Confidence exists to decide one thing: *do we need to ask the user?* It is
 * not a quality score and it is never shown as a percentage in the primary UI —
 * users see three buckets (verified / needs confirmation / missing).
 *
 * The scale is deliberately pessimistic. Under-confidence costs one tap in the
 * batch review; over-confidence writes a wrong number into someone's journal
 * and they may never notice.
 */

import type { ExtractedField, FieldKey, FieldMap, VerificationState } from '../types';
import { clamp01 } from '../normalize/fields';
import { AUTO_ACCEPT_THRESHOLD, DISCARD_THRESHOLD } from './thresholds';

export { AUTO_ACCEPT_THRESHOLD, DISCARD_THRESHOLD };

export interface ConfidenceInputs {
  /** OCR engine confidence for the source block, 0..1. Undefined when unknown. */
  ocrConfidence?: number;
  /** Did the value match a strict, anchored pattern rather than a loose one? */
  patternStrength: 'anchored' | 'labelled' | 'positional' | 'loose';
  /** Was the value found inside the region the adapter expected? */
  inExpectedRegion: boolean;
  /** Independent corroboration, e.g. the same symbol in two places. */
  corroborations: number;
  /** Value failed a domain plausibility check (e.g. stop on the wrong side). */
  implausible?: boolean;
  /** Source image was low resolution or heavily compressed. */
  degradedImage?: boolean;
  /** Value came from the AI fallback rather than deterministic parsing. */
  fromAiFallback?: boolean;
}

const PATTERN_BASE: Record<ConfidenceInputs['patternStrength'], number> = {
  // Matched a platform-specific anchored pattern (label + value + units).
  anchored: 0.9,
  // Found next to a recognised label.
  labelled: 0.78,
  // Found in the right screen region but without a label.
  positional: 0.6,
  // Matched a generic shape (e.g. "looks like a price") anywhere on screen.
  loose: 0.4,
};

/**
 * Compute a field confidence from extraction signals.
 *
 * Multiplicative penalties, additive bonuses, clamped to 0..1.
 */
export function scoreField(inputs: ConfidenceInputs): number {
  let score = PATTERN_BASE[inputs.patternStrength];

  // OCR engine confidence scales the result. A weak read of a strong pattern is
  // still a weak read.
  if (typeof inputs.ocrConfidence === 'number') {
    const ocr = clamp01(inputs.ocrConfidence);
    // Map engine confidence into 0.6..1.0 so a mid-confidence read is a
    // moderate penalty rather than a catastrophic one.
    score *= 0.6 + 0.4 * ocr;
  }

  if (!inputs.inExpectedRegion) score *= 0.85;
  if (inputs.degradedImage) score *= 0.8;
  if (inputs.fromAiFallback) score *= 0.75;

  // Each independent corroboration adds a diminishing bonus.
  for (let i = 0; i < Math.min(inputs.corroborations, 3); i++) {
    score += 0.06 / (i + 1);
  }

  // An implausible value is capped below the auto-accept threshold no matter
  // how clean the read was — we always ask.
  if (inputs.implausible) score = Math.min(score, 0.4);

  return clamp01(score);
}

/** Derive the verification state a scored field should carry. */
export function stateForScore(
  score: number,
  hasValue: boolean,
  existing?: VerificationState,
): VerificationState {
  if (existing === 'user_confirmed' || existing === 'conflicting') return existing;
  if (!hasValue) return 'missing';
  return score >= AUTO_ACCEPT_THRESHOLD ? 'verified_visible' : 'inferred';
}

/** True when the field should be queued for the user to confirm. */
export function needsConfirmation(field: ExtractedField): boolean {
  if (field.verificationState === 'user_confirmed') return false;
  if (field.verificationState === 'conflicting') return true;
  if (field.verificationState === 'missing') return false; // missing is a valid resting state
  return field.confidence < AUTO_ACCEPT_THRESHOLD;
}

/**
 * Fields that must be confirmed for a session to be usable, in the order we
 * ask about them. Instrument first — everything else is meaningless without it.
 */
export const CONFIRMATION_PRIORITY: FieldKey[] = [
  'instrument',
  'direction',
  'entry_value',
  'position_state',
  'timeframe',
  'stop_price',
  'target_price',
  'size',
  'displayed_pl',
  'current_price',
  'screenshot_timestamp',
  'account_currency',
  'broker_label',
  'platform',
];

/** Fields the user may skip without blocking anything. */
export const OPTIONAL_FIELDS = new Set<FieldKey>([
  'timeframe', 'size', 'broker_label', 'account_currency', 'current_price', 'target_price', 'stop_price',
]);

export interface ScreenshotConfidence {
  /** 0..1 aggregate across the fields that actually matter for this type. */
  overall: number;
  verifiedCount: number;
  needsConfirmationCount: number;
  missingCount: number;
  conflictingCount: number;
  /** Ordered list of field keys the user should be asked about. */
  confirmationQueue: FieldKey[];
}

/**
 * Summarise a field map for the UI.
 *
 * `overall` weights the fields the user actually depends on. Missing optional
 * fields do not drag the score down — a chart screenshot with no visible stop
 * is a complete, honest record of a chart with no visible stop.
 */
export function summariseConfidence(fields: FieldMap): ScreenshotConfidence {
  let verified = 0;
  let needs = 0;
  let missing = 0;
  let conflicting = 0;
  let weightedSum = 0;
  let weightTotal = 0;

  for (const key of CONFIRMATION_PRIORITY) {
    const field = fields[key];
    if (!field) continue;
    const weight = OPTIONAL_FIELDS.has(key) ? 0.4 : 1;

    switch (field.verificationState) {
      case 'verified_visible':
      case 'user_confirmed':
        verified++;
        weightedSum += weight * Math.max(field.confidence, field.verificationState === 'user_confirmed' ? 1 : 0);
        weightTotal += weight;
        break;
      case 'conflicting':
        conflicting++;
        needs++;
        weightedSum += weight * field.confidence;
        weightTotal += weight;
        break;
      case 'inferred':
        needs++;
        weightedSum += weight * field.confidence;
        weightTotal += weight;
        break;
      case 'missing':
        missing++;
        // Missing required fields count against the score; missing optional
        // fields are simply not counted.
        if (!OPTIONAL_FIELDS.has(key)) {
          weightTotal += weight;
        }
        break;
    }
  }

  const queue = CONFIRMATION_PRIORITY.filter((k) => {
    const f = fields[k];
    return f ? needsConfirmation(f) : false;
  });

  return {
    overall: weightTotal === 0 ? 0 : clamp01(weightedSum / weightTotal),
    verifiedCount: verified,
    needsConfirmationCount: needs,
    missingCount: missing,
    conflictingCount: conflicting,
    confirmationQueue: queue,
  };
}

/** Three-bucket label used everywhere in the UI. Never a raw percentage. */
export type ConfidenceBand = 'verified' | 'needs_confirmation' | 'missing';

export function bandForField(field: ExtractedField): ConfidenceBand {
  if (field.verificationState === 'missing') return 'missing';
  if (field.verificationState === 'user_confirmed') return 'verified';
  if (field.verificationState === 'verified_visible' && field.confidence >= AUTO_ACCEPT_THRESHOLD) return 'verified';
  return 'needs_confirmation';
}

/**
 * Plausibility checks that feed `implausible`. These never modify a value; they
 * only lower confidence so the user is asked.
 */
export function checkPlausibility(fields: FieldMap): { key: FieldKey; issue: string }[] {
  const issues: { key: FieldKey; issue: string }[] = [];
  const num = (k: FieldKey) => {
    const v = fields[k]?.normalizedValue;
    return typeof v === 'number' ? v : null;
  };

  const entry = num('entry_value');
  const stop = num('stop_price');
  const target = num('target_price');
  const direction = fields.direction?.normalizedValue as string | null | undefined;

  if (entry !== null && stop !== null && direction) {
    if (direction === 'long' && stop >= entry) {
      issues.push({ key: 'stop_price', issue: 'Stop is at or above entry for a long position.' });
    }
    if (direction === 'short' && stop <= entry) {
      issues.push({ key: 'stop_price', issue: 'Stop is at or below entry for a short position.' });
    }
  }
  if (entry !== null && target !== null && direction) {
    if (direction === 'long' && target <= entry) {
      issues.push({ key: 'target_price', issue: 'Target is at or below entry for a long position.' });
    }
    if (direction === 'short' && target >= entry) {
      issues.push({ key: 'target_price', issue: 'Target is at or above entry for a short position.' });
    }
  }

  // Order-of-magnitude sanity between entry and current price.
  const current = num('current_price');
  if (entry !== null && current !== null && entry > 0 && current > 0) {
    const ratio = Math.max(entry, current) / Math.min(entry, current);
    if (ratio > 5) {
      issues.push({ key: 'current_price', issue: 'Entry and current price differ by more than 5x.' });
    }
  }

  return issues;
}
