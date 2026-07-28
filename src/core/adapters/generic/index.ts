/**
 * Generic chart adapter.
 *
 * The deliberate low-confidence path. When neither MetaTrader nor TradingView
 * is recognised, this adapter records what is unambiguously visible (a symbol,
 * a timeframe) and nothing else.
 *
 * Its purpose is to let a user keep an unsupported screenshot in their journal
 * without Trace pretending to understand it. Every field it produces is capped
 * below the auto-accept threshold, so the user is always asked.
 */

import type {
  FieldMap,
  ParseContext,
  PlatformAdapter,
  PlatformDetection,
  ScreenshotType,
  TypeDetection,
} from '../../types';
import { buildField, missingField } from '../../normalize/fields';
import { normalizeInstrument } from '../../normalize/instrument';
import { normalizeTimeframe } from '../../normalize/timeframe';
import { evidenceFor, findFirst, looksDegraded } from '../shared';

export const GENERIC_PARSER_VERSION = 'generic@2026.07.1';

/** Nothing the generic adapter produces is ever auto-accepted. */
const GENERIC_CONFIDENCE_CAP = 0.55;

function detectPlatform(ctx: ParseContext): PlatformDetection {
  // The generic adapter is the fallback, so it always "matches" weakly. The
  // registry only selects it when no specific adapter clears its threshold.
  const hasChartish = /\b(chart|price|open|high|low|close|vol|buy|sell|long|short)\b/i.test(ctx.ocr.fullText);
  return {
    platform: 'generic',
    confidence: hasChartish ? 0.3 : 0.1,
    reasons: hasChartish
      ? ['Some market-related words are present, but no supported platform was identified.']
      : ['No supported platform identified and no market-related content recognised.'],
  };
}

function detectScreenshotType(ctx: ParseContext): TypeDetection {
  // We never claim a specific supported screen type from a generic image.
  // Doing so is exactly the failure mode the product forbids.
  const priceCount = (ctx.ocr.fullText.match(/\d+[.,]\d{2,6}/g) ?? []).length;
  if (priceCount >= 4) {
    return {
      type: 'unknown',
      confidence: 0.4,
      reasons: [
        'Several price-shaped numbers are present, but the layout does not match a supported platform.',
      ],
    };
  }
  return {
    type: 'unknown',
    confidence: 0.2,
    reasons: ['No recognisable trading-platform layout.'],
  };
}

function extractFields(ctx: ParseContext, _type: ScreenshotType): FieldMap {
  const v = GENERIC_PARSER_VERSION;
  const fields: FieldMap = {};
  const degraded = looksDegraded(ctx.ocr);
  const confidence = degraded ? GENERIC_CONFIDENCE_CAP * 0.7 : GENERIC_CONFIDENCE_CAP;

  fields.platform = buildField({
    key: 'platform',
    rawValue: null,
    normalizedValue: 'generic',
    confidence: 0.3,
    evidence: [{ source: 'derivation', detail: 'No supported platform was identified.' }],
    extractionMethod: 'derived',
    parserVersion: v,
  });

  // A recognisable instrument symbol is the only thing worth reading from an
  // unsupported layout — and only when it normalises to a known market.
  const symbolHit = findFirst(ctx.ocr, /\b([A-Z]{3,12}(?:[:/][A-Z]{3,6})?)\b/);
  const instrument = symbolHit ? normalizeInstrument(symbolHit.match[1]) : null;
  fields.instrument = instrument && instrument.assetClass !== 'unknown'
    ? buildField({
        key: 'instrument',
        rawValue: symbolHit!.match[1],
        normalizedValue: instrument.symbol,
        confidence,
        evidence: evidenceFor(symbolHit!, 'A recognisable instrument symbol appears in the image.'),
        boundingBox: symbolHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
        // Never verified — the layout is unsupported, so the user decides.
        verificationState: 'inferred',
      })
    : missingField('instrument', v, 'No recognisable instrument symbol found.');

  const tfHit = findFirst(ctx.ocr, /\b(M[13456]|M1[025]|M30|H[1234689]|H12|D1|W1|MN1?)\b/);
  const timeframe = tfHit ? normalizeTimeframe(tfHit.match[1]) : null;
  fields.timeframe = timeframe
    ? buildField({
        key: 'timeframe',
        rawValue: tfHit!.match[1],
        normalizedValue: timeframe.label,
        confidence,
        evidence: evidenceFor(tfHit!, 'A timeframe-shaped token appears in the image.'),
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
        verificationState: 'inferred',
      })
    : missingField('timeframe', v, 'No timeframe token found.');

  const notSupported = 'This layout is not supported, so nothing was read for this field.';
  for (const key of [
    'direction', 'entry_value', 'current_price', 'target_price', 'stop_price',
    'size', 'position_state', 'displayed_pl', 'screenshot_timestamp',
    'broker_label', 'account_currency',
  ] as const) {
    fields[key] = missingField(key, v, notSupported);
  }

  return fields;
}

export const genericAdapter: PlatformAdapter = {
  id: 'generic',
  displayName: 'Generic chart (low confidence)',
  parserVersion: GENERIC_PARSER_VERSION,
  knownLimitations: [
    'Nothing from a generic screenshot is ever auto-accepted; every field must be confirmed by you.',
    'Only an instrument symbol and a timeframe token are looked for. Prices, direction and size are always recorded as missing.',
    'The screenshot type is always recorded as unknown — Trace will not guess which screen this is.',
    'Adding this screenshot to a session always requires your explicit confirmation.',
  ],
  detectPlatform,
  detectScreenshotType,
  extractFields,
};
