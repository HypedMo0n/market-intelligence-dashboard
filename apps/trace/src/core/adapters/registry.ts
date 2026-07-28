/**
 * Platform adapter registry and the deterministic parsing pipeline.
 *
 * Adding a platform = write an adapter + register it here. The pipeline below
 * does not change.
 */

import type {
  FieldMap,
  ParseContext,
  ParseResult,
  Platform,
  PlatformAdapter,
} from '../types';
import { checkPlausibility, summariseConfidence, type ScreenshotConfidence } from '../confidence';
import { genericAdapter } from './generic';
import { metaTraderAdapter } from './metatrader';
import { tradingViewAdapter } from './tradingview';

/**
 * Adapters in priority order. The generic adapter is intentionally excluded
 * from detection — it is only ever the fallback.
 */
export const SPECIFIC_ADAPTERS: PlatformAdapter[] = [metaTraderAdapter, tradingViewAdapter];

export const ALL_ADAPTERS: PlatformAdapter[] = [...SPECIFIC_ADAPTERS, genericAdapter];

/**
 * A specific adapter must clear this to be used. Below it we fall back to the
 * generic adapter rather than parse with a guessed platform.
 */
export const PLATFORM_SELECTION_THRESHOLD = 0.55;

/**
 * Margin a winning adapter must have over the runner-up. Two adapters both
 * scoring ~0.6 means the image is ambiguous, and parsing it with either one
 * would be a coin flip presented as a fact.
 */
export const PLATFORM_MARGIN = 0.15;

export function getAdapter(platform: Platform): PlatformAdapter {
  switch (platform) {
    case 'metatrader4':
    case 'metatrader5':
      return metaTraderAdapter;
    case 'tradingview':
      return tradingViewAdapter;
    default:
      return genericAdapter;
  }
}

export interface AdapterSelection {
  adapter: PlatformAdapter;
  detection: ReturnType<PlatformAdapter['detectPlatform']>;
  /** All scores, for the "why did it choose this?" debug view. */
  scores: { id: Platform; confidence: number; reasons: string[] }[];
  /** True when we fell back because no adapter was confident enough. */
  fellBack: boolean;
}

export function selectAdapter(ctx: ParseContext): AdapterSelection {
  const scores = SPECIFIC_ADAPTERS.map((adapter) => {
    const detection = adapter.detectPlatform(ctx);
    return { adapter, detection };
  }).sort((a, b) => b.detection.confidence - a.detection.confidence);

  const allScores = scores.map((s) => ({
    id: s.detection.platform,
    confidence: s.detection.confidence,
    reasons: s.detection.reasons,
  }));

  const best = scores[0];
  const runnerUp = scores[1];

  const clearsThreshold = best && best.detection.confidence >= PLATFORM_SELECTION_THRESHOLD;
  const clearsMargin =
    !runnerUp || best.detection.confidence - runnerUp.detection.confidence >= PLATFORM_MARGIN;

  if (clearsThreshold && clearsMargin) {
    return { adapter: best.adapter, detection: best.detection, scores: allScores, fellBack: false };
  }

  const genericDetection = genericAdapter.detectPlatform(ctx);
  if (clearsThreshold && !clearsMargin) {
    genericDetection.reasons.unshift(
      'Two platforms scored similarly, so Trace did not guess between them.',
    );
  }
  return {
    adapter: genericAdapter,
    detection: genericDetection,
    scores: [...allScores, { id: 'generic', confidence: genericDetection.confidence, reasons: genericDetection.reasons }],
    fellBack: true,
  };
}

/**
 * Run the deterministic pipeline: detect platform → detect screen type →
 * extract fields → apply plausibility penalties.
 *
 * Never throws on bad input; a malformed OCR result yields an `unknown`
 * screenshot with all fields missing.
 */
export function parseScreenshot(ctx: ParseContext): ParseResult {
  const selection = selectAdapter(ctx);
  const { adapter } = selection;

  const screenshotType = adapter.detectScreenshotType(ctx);

  // An unknown screen type produces no extracted fields at all. Extracting from
  // a screen we could not identify is how false records get created.
  const fields: FieldMap =
    screenshotType.type === 'unknown' ? {} : adapter.extractFields(ctx, screenshotType.type);

  applyPlausibilityPenalties(fields);

  return {
    platform: selection.detection,
    screenshotType,
    fields,
    parserVersion: adapter.parserVersion,
    limitations: adapter.knownLimitations,
  };
}

/**
 * Lower confidence and mark conflicts where extracted values contradict each
 * other. Values themselves are never changed.
 */
export function applyPlausibilityPenalties(fields: FieldMap): void {
  const issues = checkPlausibility(fields);
  for (const { key, issue } of issues) {
    const field = fields[key];
    if (!field || field.normalizedValue === null) continue;
    if (field.verificationState === 'user_confirmed') continue;
    field.confidence = Math.min(field.confidence, 0.4);
    field.verificationState = 'conflicting';
    field.evidence = [...field.evidence, { source: 'derivation', detail: issue }];
  }
}

export interface ProcessedScreenshot extends ParseResult {
  confidence: ScreenshotConfidence;
  adapterFellBack: boolean;
  adapterScores: AdapterSelection['scores'];
}

/** Full deterministic processing result, ready to persist. */
export function processScreenshot(ctx: ParseContext): ProcessedScreenshot {
  const selection = selectAdapter(ctx);
  const parsed = parseScreenshot(ctx);
  return {
    ...parsed,
    confidence: summariseConfidence(parsed.fields),
    adapterFellBack: selection.fellBack,
    adapterScores: selection.scores,
  };
}

/** Platforms shown in Settings → Supported platforms. */
export function supportedPlatforms() {
  return ALL_ADAPTERS.map((a) => ({
    id: a.id,
    displayName: a.displayName,
    parserVersion: a.parserVersion,
    knownLimitations: a.knownLimitations,
  }));
}
