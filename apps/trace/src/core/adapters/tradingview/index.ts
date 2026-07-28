/**
 * TradingView mobile adapter.
 *
 * TradingView is a charting tool first, so most screenshots are charts. The
 * things that reliably appear:
 *   - Top-left symbol + exchange, e.g. `EURUSD · 15 · OANDA`.
 *   - An OHLC legend row: `O 1.08451 H 1.08502 L 1.08390 C 1.08477`.
 *   - A right-hand price scale with a highlighted last price.
 *   - Bottom toolbar with a drawing/indicator/alert row.
 *
 * TradingView paper trading exists but is not a supported extraction target in
 * V1 — those screens are classified `unknown` rather than mis-parsed as a
 * broker position list.
 */

import type {
  FieldMap,
  ParseContext,
  PlatformAdapter,
  PlatformDetection,
  ScreenshotType,
  TypeDetection,
} from '../../types';
import { scoreField } from '../../confidence';
import {
  buildField,
  missingField,
  normalizeDirection,
  normalizePrice,
} from '../../normalize/fields';
import { normalizeInstrument } from '../../normalize/instrument';
import { normalizeTimeframe } from '../../normalize/timeframe';
import { parseScreenshotTimestamp } from '../../normalize/time';
import { localeToSeparatorHint } from '../../normalize/numbers';
import {
  countMatches,
  evidenceFor,
  findAll,
  findFirst,
  looksDegraded,
  PRICE_TOKEN,
  valueForLabel,
  type Region,
} from '../shared';

export const TV_PARSER_VERSION = 'tradingview@2026.07.1';

export const TV_REGIONS: Record<string, Region> = {
  header: { id: 'header', top: 0.03, bottom: 0.11, description: 'Symbol, timeframe and exchange header.' },
  legend: { id: 'legend', top: 0.09, bottom: 0.22, description: 'OHLC legend and indicator values.' },
  chart: { id: 'chart', top: 0.11, bottom: 0.82, description: 'Chart canvas.' },
  priceScale: { id: 'priceScale', top: 0.11, bottom: 0.82, left: 0.78, right: 1, description: 'Right price scale.' },
  timeScale: { id: 'timeScale', top: 0.78, bottom: 0.88, description: 'Bottom time scale.' },
  toolbar: { id: 'toolbar', top: 0.86, bottom: 1, description: 'Bottom toolbar.' },
};

const TV_MARKERS = [
  /\btradingview\b/i,
  /\bO\s*[\d.,]+\s*H\s*[\d.,]+\s*L\s*[\d.,]+\s*C\s*[\d.,]+/i,
  /\b(oanda|fx_idc|binance|coinbase|nasdaq|nyse|forexcom|capitalcom|pepperstone|icmarkets|saxo|bitstamp)\s*[:·]/i,
  /\bvol\b\s*[\d.,]+[km]?/i,
  /\bindicators?\b/i,
  /\bwatchlist\b/i,
  /\breplay\b/i,
];

/** `EURUSD · 15 · OANDA` or `OANDA:EURUSD`. */
const TV_HEADER_SYMBOL = /\b([A-Z]{2,12}:)?([A-Z]{3,12}(?:USD|USDT|EUR|GBP|JPY)?)\b/;
const TV_TIMEFRAME_TOKEN = /\b(\d{1,4})\s*(m|h|d|w|D|W|M)?\b(?!\d)/;

function detectPlatform(ctx: ParseContext): PlatformDetection {
  const reasons: string[] = [];
  let score = 0;

  if (/\btradingview\b/i.test(ctx.ocr.fullText)) {
    score += 0.5;
    reasons.push('TradingView branding present.');
  }

  const ohlc = findFirst(ctx.ocr, /\bO\s*[\d.,]+\s*H\s*[\d.,]+\s*L\s*[\d.,]+\s*C\s*[\d.,]+/i);
  if (ohlc) {
    score += 0.4;
    reasons.push('TradingView OHLC legend row.');
  }

  const markers = countMatches(ctx.ocr, TV_MARKERS);
  if (markers >= 2) {
    score += 0.25;
    reasons.push(`${markers} TradingView interface markers.`);
  }

  // The `EXCHANGE:SYMBOL` form is TradingView-specific.
  if (/\b[A-Z]{2,12}:[A-Z]{3,12}\b/.test(ctx.ocr.fullText)) {
    score += 0.2;
    reasons.push('Exchange-prefixed symbol notation.');
  }

  // MetaTrader-only labels rule TradingView out.
  if (/\bs\s*\/\s*l\b|\bt\s*\/\s*p\b|\bfree margin\b/i.test(ctx.ocr.fullText)) {
    score -= 0.4;
    reasons.push('MetaTrader-specific labels present — not TradingView.');
  }

  return { platform: 'tradingview', confidence: Math.min(1, Math.max(0, score)), reasons };
}

function detectScreenshotType(ctx: ParseContext): TypeDetection {
  const text = ctx.ocr.fullText;
  const reasons: string[] = [];

  if (/\beconomic calendar\b/i.test(text) || (/\bcalendar\b/i.test(text) && /\b(actual|forecast|previous)\b/i.test(text))) {
    reasons.push('Economic calendar columns present.');
    return { type: 'economic_calendar', confidence: 0.84, reasons };
  }

  // TradingView paper-trading / broker panel. Explicitly NOT a supported
  // extraction target in V1 — we say unknown rather than guess.
  if (/\b(paper trading|trading panel|positions|orders)\b/i.test(text) && /\b(qty|quantity)\b/i.test(text)) {
    reasons.push('TradingView trading panel is not a supported screen type in V1.');
    return { type: 'unknown', confidence: 0.55, reasons };
  }

  const hasOhlc = !!findFirst(ctx.ocr, /\bO\s*[\d.,]+/i, TV_REGIONS.legend);
  const hasScale = findAll(ctx.ocr, PRICE_TOKEN, TV_REGIONS.priceScale).length >= 3;

  if (hasOhlc || hasScale) {
    // A drawn long/short position tool renders `Long Position` / `Risk/Reward`
    // with entry, target and stop labels.
    if (/\b(long position|short position|risk\/reward|risk reward)\b/i.test(text)) {
      reasons.push('Position or risk/reward drawing tool visible on the chart.');
      return { type: 'chart_with_open_position', confidence: 0.74, reasons };
    }
    reasons.push('Chart with price scale and legend, no position drawing.');
    return { type: 'chart_pre_decision', confidence: 0.76, reasons };
  }

  if (/\bwatchlist\b/i.test(text)) {
    reasons.push('Watchlist screen is not a session screenshot.');
    return { type: 'unknown', confidence: 0.6, reasons };
  }

  reasons.push('No TradingView screen signature matched.');
  return { type: 'unknown', confidence: 0.2, reasons };
}

function extractFields(ctx: ParseContext, type: ScreenshotType): FieldMap {
  const fields: FieldMap = {};
  const v = TV_PARSER_VERSION;
  const hint = localeToSeparatorHint(ctx.locale);
  const degraded = looksDegraded(ctx.ocr);

  fields.platform = buildField({
    key: 'platform',
    rawValue: 'TradingView',
    normalizedValue: 'tradingview',
    confidence: 0.9,
    evidence: [{ source: 'derivation', detail: 'Platform detected from screen layout.' }],
    extractionMethod: 'ocr_pattern',
    parserVersion: v,
  });

  // --- Instrument -----------------------------------------------------------
  const symbolHit = findFirst(ctx.ocr, TV_HEADER_SYMBOL, TV_REGIONS.header)
    ?? findFirst(ctx.ocr, /\b[A-Z]{2,12}:[A-Z]{3,12}\b/);
  const rawSymbol = symbolHit ? symbolHit.match[0] : null;
  const instrument = normalizeInstrument(rawSymbol);
  fields.instrument = instrument
    ? buildField({
        key: 'instrument',
        rawValue: rawSymbol,
        normalizedValue: instrument.symbol,
        confidence: scoreField({
          ocrConfidence: symbolHit!.block.confidence,
          patternStrength: rawSymbol!.includes(':') ? 'anchored' : 'positional',
          inExpectedRegion: true,
          corroborations: findAll(ctx.ocr, new RegExp(`\\b${instrument.symbol}\\b`)).length > 1 ? 1 : 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(symbolHit!, 'Symbol read from the chart header.'),
        boundingBox: symbolHit!.block.boundingBox,
        extractionMethod: 'ocr_region',
        parserVersion: v,
      })
    : missingField('instrument', v, 'No symbol readable in the chart header.');

  // --- Timeframe ------------------------------------------------------------
  // The header renders `EURUSD · 15 · OANDA`; take the middle token.
  const headerBlocks = findAll(ctx.ocr, /·|•|\|/, TV_REGIONS.header);
  let tfRaw: string | null = null;
  let tfBlockIndex: number | undefined;
  if (headerBlocks.length > 0) {
    const parts = headerBlocks[0].block.text.split(/[·•|]/).map((s) => s.trim());
    for (const part of parts.slice(1)) {
      if (TV_TIMEFRAME_TOKEN.test(part) && normalizeTimeframe(part)) {
        tfRaw = part;
        tfBlockIndex = headerBlocks[0].blockIndex;
        break;
      }
    }
  }
  if (!tfRaw) {
    const tfHit = findFirst(ctx.ocr, /\b(\d{1,4}(?:m|h|D|W|M)?)\b/, TV_REGIONS.header);
    if (tfHit && normalizeTimeframe(tfHit.match[1])) {
      tfRaw = tfHit.match[1];
      tfBlockIndex = tfHit.blockIndex;
    }
  }
  const timeframe = normalizeTimeframe(tfRaw);
  fields.timeframe = timeframe
    ? buildField({
        key: 'timeframe',
        rawValue: tfRaw,
        normalizedValue: timeframe.label,
        confidence: scoreField({
          patternStrength: 'positional',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_region', detail: 'Timeframe token in the chart header.', ocrBlockIndex: tfBlockIndex }],
        extractionMethod: 'ocr_region',
        parserVersion: v,
      })
    : missingField('timeframe', v, 'No timeframe token in the chart header.');

  // --- Current price --------------------------------------------------------
  // Prefer the OHLC legend close value; it is labelled and unambiguous.
  const closeHit = findFirst(ctx.ocr, new RegExp(`\\bC\\s*(${PRICE_TOKEN.source})`, 'i'), TV_REGIONS.legend);
  const close = closeHit ? normalizePrice(closeHit.match[1], hint) : null;
  fields.current_price = close !== null
    ? buildField({
        key: 'current_price',
        rawValue: closeHit!.match[1],
        normalizedValue: close,
        confidence: scoreField({
          ocrConfidence: closeHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(closeHit!, 'Close value from the OHLC legend.'),
        boundingBox: closeHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('current_price', v, 'No OHLC legend close value visible.');

  // --- Position drawing tool values ----------------------------------------
  // Only present when the user drew a Long/Short Position tool.
  const isPositionDrawing = type === 'chart_with_open_position';

  const entryHit = isPositionDrawing ? valueForLabel(ctx.ocr, /\bentry\b/i, PRICE_TOKEN) : null;
  const entry = normalizePrice(entryHit?.raw, hint);
  fields.entry_value = entry !== null
    ? buildField({
        key: 'entry_value',
        rawValue: entryHit!.raw,
        normalizedValue: entry,
        confidence: scoreField({
          ocrConfidence: entryHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_line', detail: 'Entry level from the position drawing tool.', ocrBlockIndex: entryHit!.blockIndex }],
        boundingBox: entryHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField(
        'entry_value',
        v,
        'TradingView charts do not show a broker entry price. Add it yourself if this chart records a decision.',
      );

  const targetHit = isPositionDrawing ? valueForLabel(ctx.ocr, /\b(target|profit level|tp)\b/i, PRICE_TOKEN) : null;
  const target = normalizePrice(targetHit?.raw, hint);
  fields.target_price = target !== null
    ? buildField({
        key: 'target_price',
        rawValue: targetHit!.raw,
        normalizedValue: target,
        confidence: scoreField({
          ocrConfidence: targetHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_line', detail: 'Target level from the position drawing tool.', ocrBlockIndex: targetHit!.blockIndex }],
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('target_price', v, 'No target level drawn on this chart.');

  const stopHit = isPositionDrawing ? valueForLabel(ctx.ocr, /\b(stop|invalidation|sl)\b/i, PRICE_TOKEN) : null;
  const stop = normalizePrice(stopHit?.raw, hint);
  fields.stop_price = stop !== null
    ? buildField({
        key: 'stop_price',
        rawValue: stopHit!.raw,
        normalizedValue: stop,
        confidence: scoreField({
          ocrConfidence: stopHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_line', detail: 'Stop level from the position drawing tool.', ocrBlockIndex: stopHit!.blockIndex }],
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('stop_price', v, 'No stop level drawn on this chart.');

  // --- Direction ------------------------------------------------------------
  const dirHit = findFirst(ctx.ocr, /\b(long|short)\s+position\b/i)
    ?? findFirst(ctx.ocr, /\b(long|short)\b/i, TV_REGIONS.chart);
  const direction = dirHit ? normalizeDirection(dirHit.match[1]) : null;
  fields.direction = direction
    ? buildField({
        key: 'direction',
        rawValue: dirHit!.match[1],
        normalizedValue: direction,
        confidence: scoreField({
          ocrConfidence: dirHit!.block.confidence,
          patternStrength: /position/i.test(dirHit!.match[0]) ? 'anchored' : 'loose',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(dirHit!, 'Direction from the position drawing tool label.'),
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('direction', v, 'No direction label on this chart.');

  // --- Timestamp ------------------------------------------------------------
  const tsHit = findFirst(ctx.ocr, /\b\d{1,2}\s+[A-Za-z]{3,9}\s+'?\d{2,4},?\s+\d{1,2}:\d{2}\b/)
    ?? findFirst(ctx.ocr, /\b[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{1,2}:\d{2}\b/);
  const ts = tsHit ? parseScreenshotTimestamp(tsHit.match[0].replace(/'(\d{2})/, '20$1'), ctx.timezone) : null;
  fields.screenshot_timestamp = ts
    ? buildField({
        key: 'screenshot_timestamp',
        rawValue: tsHit!.match[0],
        normalizedValue: ts.iso,
        confidence: scoreField({
          ocrConfidence: tsHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(tsHit!, 'Timestamp from the chart crosshair or time scale.'),
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
        verificationState: ts.zoneAssumed ? 'inferred' : 'verified_visible',
      })
    : missingField('screenshot_timestamp', v, 'No timestamp visible on the chart.');

  // --- Fields TradingView charts genuinely never show ------------------------
  fields.size = missingField('size', v, 'TradingView charts do not display a broker position size.');
  fields.displayed_pl = missingField('displayed_pl', v, 'TradingView charts do not display broker profit/loss.');
  fields.position_state = missingField('position_state', v, 'TradingView charts do not display an open/closed state.');
  fields.account_currency = missingField('account_currency', v, 'No account is connected on a TradingView chart.');
  fields.broker_label = missingField('broker_label', v, 'The exchange shown is a data source, not the broker used.');

  return fields;
}

export const tradingViewAdapter: PlatformAdapter = {
  id: 'tradingview',
  displayName: 'TradingView',
  parserVersion: TV_PARSER_VERSION,
  knownLimitations: [
    'TradingView charts carry no broker data, so size, profit/loss and open/closed state are always recorded as missing.',
    'Entry, target and stop are only read when the Long/Short Position drawing tool is on the chart.',
    'The TradingView paper-trading panel is classified as unknown rather than parsed, to avoid presenting simulated fills as broker records.',
    'The exchange prefix is a data source (e.g. OANDA), not evidence of where a decision was recorded.',
    'Custom chart layouts that hide the OHLC legend leave current price missing.',
    'Dark-mode and light-mode both parse, but heavily customised colour themes can reduce OCR quality.',
  ],
  detectPlatform,
  detectScreenshotType,
  extractFields,
};
