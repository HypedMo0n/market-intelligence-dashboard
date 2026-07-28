/**
 * MetaTrader 4/5 mobile adapter.
 *
 * Covers the screens a retail user actually screenshots on the MT4/MT5 mobile
 * apps: the chart, the Trade tab (open positions), and the History tab.
 *
 * Layout notes that drive the regions below (MT5 iOS/Android portrait):
 *   - Symbol + timeframe live in the top toolbar.
 *   - The chart occupies the middle ~70%.
 *   - Trade/History tabs render a header summary row then a list of rows, each
 *     `SYMBOL, direction size` on line one and prices on line two.
 *   - A bottom tab bar (Quotes / Chart / Trade / History / ...) is the single
 *     most reliable platform fingerprint.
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
  normalizeMoney,
  normalizePositionState,
  normalizePrice,
  normalizeSize,
  normalizeCurrency,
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
  SIZE_TOKEN,
  valueForLabel,
  type Hit,
  type Region,
} from '../shared';

export const MT_PARSER_VERSION = 'metatrader@2026.07.1';

// ---------------------------------------------------------------------------
// Regions
// ---------------------------------------------------------------------------

export const MT_REGIONS: Record<string, Region> = {
  toolbar: { id: 'toolbar', top: 0.03, bottom: 0.13, description: 'Top toolbar: symbol, timeframe, chart tools.' },
  // Wider fallback. The toolbar does not always sit at a fixed offset: an open
  // account drawer, a notification banner, or a taller status bar all push it
  // down. Values found here are scored `positional` rather than `anchored`, so
  // the looser search costs confidence rather than correctness.
  header: { id: 'header', top: 0.03, bottom: 0.32, description: 'Toolbar area, allowing for a shifted layout.' },
  chart: { id: 'chart', top: 0.13, bottom: 0.78, description: 'Chart canvas and price-line labels.' },
  priceAxis: { id: 'priceAxis', top: 0.13, bottom: 0.78, left: 0.75, right: 1, description: 'Right-hand price axis.' },
  list: { id: 'list', top: 0.1, bottom: 0.88, description: 'Trade / History list rows.' },
  summary: { id: 'summary', top: 0.08, bottom: 0.22, description: 'Account summary header above the list.' },
  tabBar: { id: 'tabBar', top: 0.88, bottom: 1, description: 'Bottom tab bar.' },
};

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

const MT_TAB_WORDS = [
  /\bquotes\b/i,
  /\bcharts?\b/i,
  /\btrade\b/i,
  /\bhistory\b/i,
  /\bmessages\b/i,
  /\bnews\b/i,
  /\bmailbox\b/i,
];

const MT_STRONG_MARKERS = [
  /\bmetatrader\s?[45]\b/i,
  /\bmetaquotes\b/i,
  /\bmt[45]\b/i,
  /\bfree margin\b/i,
  /\bmargin level\b/i,
  /\bs\s*\/\s*l\b/i,
  /\bt\s*\/\s*p\b/i,
  /\bswap\b/i,
];

/** MT timeframe chips are exactly these tokens. */
const MT_TIMEFRAME_TOKEN = /\b(M1|M2|M3|M4|M5|M6|M10|M12|M15|M20|M30|H1|H2|H3|H4|H6|H8|H12|D1|W1|MN1?)\b/;

function detectPlatform(ctx: ParseContext): PlatformDetection {
  const reasons: string[] = [];
  let score = 0;

  const tabHits = countMatches(ctx.ocr, MT_TAB_WORDS);
  if (tabHits >= 3) {
    score += 0.45;
    reasons.push(`Bottom navigation shows ${tabHits} MetaTrader tabs.`);
  } else if (tabHits === 2) {
    score += 0.2;
    reasons.push('Two MetaTrader-style navigation labels present.');
  }

  const strongHits = countMatches(ctx.ocr, MT_STRONG_MARKERS);
  if (strongHits > 0) {
    score += Math.min(0.45, strongHits * 0.18);
    reasons.push(`${strongHits} MetaTrader-specific label(s) found (S/L, T/P, Free Margin, …).`);
  }

  if (findFirst(ctx.ocr, MT_TIMEFRAME_TOKEN, MT_REGIONS.toolbar)) {
    score += 0.15;
    reasons.push('MetaTrader timeframe chip in the toolbar.');
  } else if (findFirst(ctx.ocr, MT_TIMEFRAME_TOKEN, MT_REGIONS.header)) {
    score += 0.1;
    reasons.push('MetaTrader timeframe chip near the top of the screen.');
  }

  // MT renders timestamps as `2024.05.17 14:32`, which no other supported
  // platform does — a very strong fingerprint.
  if (/\b\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}\b/.test(ctx.ocr.fullText)) {
    score += 0.2;
    reasons.push('MetaTrader dotted date format present.');
  }

  if (/\btradingview\b/i.test(ctx.ocr.fullText)) {
    score -= 0.5;
    reasons.push('TradingView branding present — not MetaTrader.');
  }

  return {
    platform: /\bmetatrader\s?4\b|\bmt4\b/i.test(ctx.ocr.fullText) ? 'metatrader4' : 'metatrader5',
    confidence: Math.min(1, Math.max(0, score)),
    reasons,
  };
}

/**
 * Text from everything above the bottom tab bar.
 *
 * The tab bar always contains the words "Trade" and "History", so matching the
 * full OCR text would classify every MetaTrader screen as a history screen.
 * Screen-type detection must therefore only look at content.
 */
function contentText(ctx: ParseContext): string {
  return ctx.ocr.blocks
    .filter((b) => b.boundingBox.y + b.boundingBox.height / 2 < MT_REGIONS.tabBar.top)
    .map((b) => b.text)
    .join('\n');
}

function detectScreenshotType(ctx: ParseContext): TypeDetection {
  const text = ctx.ocr.fullText;
  const content = contentText(ctx);
  const reasons: string[] = [];

  const dealRows = findAll(ctx.ocr, /\b\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}\b/).length;

  // Closed-result screen: a single deal detail with an explicit close time.
  if (/\bclosed?\b/i.test(content) && /\b(profit|loss)\b/i.test(content) && /\bclose (time|price)\b/i.test(content)) {
    reasons.push('Single closed-deal detail screen.');
    return { type: 'closed_result', confidence: 0.85, reasons };
  }

  // History screen: a "History" heading in the CONTENT area (not the tab bar),
  // a profit column, and at least one dated deal row.
  if (/\bhistory\b/i.test(content) && /\bprofit\b/i.test(content) && dealRows >= 1) {
    reasons.push('History heading above the list, with dated deal rows.');
    return { type: 'account_history', confidence: 0.88, reasons };
  }

  // Trade tab: position rows with S/L and T/P columns.
  const hasSlTp = /\bs\s*\/\s*l\b/i.test(content) || /\bt\s*\/\s*p\b/i.test(content);
  const positionRows = findAll(ctx.ocr, /\b(buy|sell)\b\s+[\d.,]+/i).length;
  // A chart screen also shows S/L and T/P, so require the absence of a chart
  // toolbar to call this a list.
  const hasChartToolbar = !!findFirst(ctx.ocr, MT_TIMEFRAME_TOKEN, MT_REGIONS.header);

  if (hasSlTp && positionRows >= 1 && !hasChartToolbar) {
    if (positionRows >= 2) {
      reasons.push(`${positionRows} position rows with S/L or T/P columns.`);
      return { type: 'position_list', confidence: 0.86, reasons };
    }
    reasons.push('One position row with S/L or T/P columns.');
    return { type: 'position_list', confidence: 0.7, reasons };
  }

  if (/\b(calendar|economic calendar)\b/i.test(text) && /\b(actual|forecast|previous)\b/i.test(text)) {
    reasons.push('Economic calendar columns present.');
    return { type: 'economic_calendar', confidence: 0.85, reasons };
  }

  // Chart screens. Distinguish "chart with an open position drawn on it" from
  // a plain pre-decision chart by the presence of a position line label.
  const hasTimeframe = hasChartToolbar;
  if (hasTimeframe) {
    const positionLine = findFirst(ctx.ocr, /\b(buy|sell)\s+[\d.,]+\s+(at|@)\s+[\d.,]+/i, MT_REGIONS.chart);
    if (positionLine || (hasSlTp && positionRows >= 1)) {
      reasons.push('Chart shows an open position line.');
      return { type: 'chart_with_open_position', confidence: 0.78, reasons };
    }
    reasons.push('Chart toolbar with symbol and timeframe, no position line visible.');
    return { type: 'chart_pre_decision', confidence: 0.72, reasons };
  }

  reasons.push('No MetaTrader screen signature matched.');
  return { type: 'unknown', confidence: 0.2, reasons };
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

/** MT symbol chip: uppercase letters, digits and broker decorations. */
const MT_SYMBOL_TOKEN = /\b([A-Z]{3,10}(?:[._-][A-Za-z]{1,5})?)\b/;

/**
 * Prices sitting to the right of the direction label on the same visual row.
 *
 * The Trade and History tabs render `SYMBOL | buy 0.10 | <open> | <current>` as
 * separate OCR blocks with no labels at all, so column position is the only
 * available evidence. Values found this way are scored `positional`, which
 * keeps them below auto-accept.
 */
function pricesOnDirectionRow(ctx: ParseContext, dirHit: Hit | null): Hit[] {
  if (!dirHit) return [];
  const rowY = dirHit.block.boundingBox.y + dirHit.block.boundingBox.height / 2;

  return ctx.ocr.blocks
    .map((block, blockIndex) => ({ block, blockIndex }))
    .filter(({ block }) => block !== dirHit.block)
    .filter(({ block }) => Math.abs(block.boundingBox.y + block.boundingBox.height / 2 - rowY) < 0.012)
    .filter(({ block }) => block.boundingBox.x > dirHit.block.boundingBox.x)
    .sort((a, b) => a.block.boundingBox.x - b.block.boundingBox.x)
    .map(({ block, blockIndex }) => {
      const match = new RegExp(`^\\s*(?:${PRICE_TOKEN.source})\\s*$`).exec(block.text);
      return match ? { block, blockIndex, match } : null;
    })
    .filter((hit): hit is Hit => hit !== null);
}

function extractFields(ctx: ParseContext, type: ScreenshotType): FieldMap {
  const fields: FieldMap = {};
  const v = MT_PARSER_VERSION;
  const hint = localeToSeparatorHint(ctx.locale);
  const degraded = looksDegraded(ctx.ocr);

  fields.platform = buildField({
    key: 'platform',
    rawValue: 'MetaTrader',
    normalizedValue: 'metatrader5',
    confidence: 0.9,
    evidence: [{ source: 'derivation', detail: 'Platform detected from screen layout.' }],
    extractionMethod: 'ocr_pattern',
    parserVersion: v,
  });

  // --- Instrument -----------------------------------------------------------
  const isChart = type === 'chart_pre_decision' || type === 'chart_with_open_position';
  const symbolHit = isChart
    ? findFirst(ctx.ocr, MT_SYMBOL_TOKEN, MT_REGIONS.toolbar)
      ?? findFirst(ctx.ocr, MT_SYMBOL_TOKEN, MT_REGIONS.header)
    : findFirst(ctx.ocr, MT_SYMBOL_TOKEN, MT_REGIONS.list);
  const symbolInStrictRegion =
    !isChart || !!findFirst(ctx.ocr, MT_SYMBOL_TOKEN, MT_REGIONS.toolbar);
  const instrument = symbolHit ? normalizeInstrument(symbolHit.match[1]) : null;
  fields.instrument = instrument
    ? buildField({
        key: 'instrument',
        rawValue: symbolHit!.match[1],
        normalizedValue: instrument.symbol,
        confidence: scoreField({
          ocrConfidence: symbolHit!.block.confidence,
          patternStrength: instrument.assetClass === 'unknown' ? 'positional' : 'anchored',
          inExpectedRegion: symbolInStrictRegion,
          corroborations: findAll(ctx.ocr, new RegExp(`\\b${instrument.symbol}\\b`)).length > 1 ? 1 : 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(symbolHit!, 'Symbol read from the MetaTrader toolbar.'),
        boundingBox: symbolHit!.block.boundingBox,
        extractionMethod: 'ocr_region',
        parserVersion: v,
      })
    : missingField('instrument', v, 'No symbol chip was readable on this screen.');

  // --- Timeframe ------------------------------------------------------------
  const tfHit = findFirst(ctx.ocr, MT_TIMEFRAME_TOKEN, MT_REGIONS.toolbar)
    ?? findFirst(ctx.ocr, MT_TIMEFRAME_TOKEN, MT_REGIONS.header);
  const timeframe = tfHit ? normalizeTimeframe(tfHit.match[1]) : null;
  fields.timeframe = timeframe
    ? buildField({
        key: 'timeframe',
        rawValue: tfHit!.match[1],
        normalizedValue: timeframe.label,
        confidence: scoreField({
          ocrConfidence: tfHit!.block.confidence,
          patternStrength: 'anchored',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(tfHit!, 'Timeframe chip in the toolbar.'),
        boundingBox: tfHit!.block.boundingBox,
        extractionMethod: 'ocr_region',
        parserVersion: v,
      })
    : missingField('timeframe', v, 'No timeframe chip visible.');

  // --- Direction ------------------------------------------------------------
  const dirHit = findFirst(ctx.ocr, /\b(buy|sell)\b/i);
  const direction = dirHit ? normalizeDirection(dirHit.match[1]) : null;
  fields.direction = direction
    ? buildField({
        key: 'direction',
        rawValue: dirHit!.match[1],
        normalizedValue: direction,
        confidence: scoreField({
          ocrConfidence: dirHit!.block.confidence,
          patternStrength: 'anchored',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(dirHit!, 'Direction label on the position row.'),
        boundingBox: dirHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('direction', v, 'No buy/sell label visible.');

  // --- Size -----------------------------------------------------------------
  // MT renders `buy 0.10` / `sell 1.00` on the position row.
  const sizeHit = findFirst(ctx.ocr, new RegExp(`\\b(?:buy|sell)\\b\\s+(${SIZE_TOKEN.source})`, 'i'));
  const size = sizeHit ? normalizeSize(sizeHit.match[1], hint) : null;
  fields.size = size !== null
    ? buildField({
        key: 'size',
        rawValue: sizeHit!.match[1],
        normalizedValue: size,
        confidence: scoreField({
          ocrConfidence: sizeHit!.block.confidence,
          patternStrength: 'anchored',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(sizeHit!, 'Volume shown next to the direction label.'),
        boundingBox: sizeHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('size', v, 'No volume visible next to the direction.');

  // --- Entry ----------------------------------------------------------------
  // Three shapes, in order of how strongly they identify an entry price:
  //   1. `buy 0.10 at 1.08451` — the chart position line.
  //   2. an explicit `Open Price` / `Price` / `Entry` label.
  //   3. the first price to the right of the direction on a list row, which is
  //      how the Trade and History tabs lay out their columns.
  const entryInline = findFirst(
    ctx.ocr,
    new RegExp(`\\b(?:buy|sell)\\b\\s+${SIZE_TOKEN.source}\\s+(?:at|@)\\s+(${PRICE_TOKEN.source})`, 'i'),
  );
  const entryLabelled = entryInline
    ? null
    : valueForLabel(ctx.ocr, /\b(open price|price|entry)\b/i, PRICE_TOKEN);
  const rowPriceHits = entryInline || entryLabelled ? [] : pricesOnDirectionRow(ctx, dirHit);
  const entryRow = rowPriceHits[0] ?? null;
  const entryRaw = entryInline?.match[1] ?? entryLabelled?.raw ?? entryRow?.match[0] ?? null;
  const entry = normalizePrice(entryRaw, hint);
  const entryBlock = (entryInline?.block ?? entryLabelled?.block ?? entryRow?.block) ?? undefined;
  const entryBlockIndex = entryInline?.blockIndex ?? entryLabelled?.blockIndex ?? entryRow?.blockIndex;
  fields.entry_value = entry !== null
    ? buildField({
        key: 'entry_value',
        rawValue: entryRaw,
        normalizedValue: entry,
        confidence: scoreField({
          ocrConfidence: entryBlock?.confidence,
          // A column position is weaker evidence than a label, so a list-row
          // entry lands below auto-accept and gets confirmed.
          patternStrength: entryInline ? 'anchored' : entryLabelled ? 'labelled' : 'positional',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [
          {
            source: entryRow && !entryInline && !entryLabelled ? 'ocr_region' : 'ocr_line',
            detail: entryInline
              ? 'Entry read from the position line on the chart.'
              : entryLabelled
                ? 'Entry read from a labelled price field.'
                : 'Entry read from the first price column on the position row.',
            ocrBlockIndex: entryBlockIndex,
          },
        ],
        boundingBox: entryBlock?.boundingBox,
        extractionMethod: entryRow && !entryInline && !entryLabelled ? 'ocr_region' : 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('entry_value', v, 'No entry price visible on this screen.');

  // --- Stop / Target --------------------------------------------------------
  const slHit = valueForLabel(ctx.ocr, /\bs\s*\/\s*l\b|\bstop ?loss\b/i, PRICE_TOKEN);
  const slValue = normalizePrice(slHit?.raw, hint);
  fields.stop_price = slValue !== null
    ? buildField({
        key: 'stop_price',
        rawValue: slHit!.raw,
        normalizedValue: slValue,
        confidence: scoreField({
          ocrConfidence: slHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_line', detail: 'Value beside the S/L label.', ocrBlockIndex: slHit!.blockIndex }],
        boundingBox: slHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('stop_price', v, 'No stop level displayed on this screen.');

  const tpHit = valueForLabel(ctx.ocr, /\bt\s*\/\s*p\b|\btake ?profit\b/i, PRICE_TOKEN);
  const tpValue = normalizePrice(tpHit?.raw, hint);
  fields.target_price = tpValue !== null
    ? buildField({
        key: 'target_price',
        rawValue: tpHit!.raw,
        normalizedValue: tpValue,
        confidence: scoreField({
          ocrConfidence: tpHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_line', detail: 'Value beside the T/P label.', ocrBlockIndex: tpHit!.blockIndex }],
        boundingBox: tpHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('target_price', v, 'No target level displayed on this screen.');

  // --- Current price --------------------------------------------------------
  // On the chart this is the highlighted right-axis label; on the Trade tab it
  // is the second price on the position row.
  const currentHit = valueForLabel(ctx.ocr, /\b(current|bid|ask|market)\b/i, PRICE_TOKEN)
    ?? (rowPriceHits[1]
      ? {
          raw: rowPriceHits[1].match[0],
          block: rowPriceHits[1].block,
          blockIndex: rowPriceHits[1].blockIndex,
          proximity: 'right' as const,
        }
      : null)
    ?? (type === 'chart_with_open_position' || type === 'chart_pre_decision'
      ? (() => {
          const axis = findAll(ctx.ocr, PRICE_TOKEN, MT_REGIONS.priceAxis);
          return axis.length > 0
            ? {
                raw: axis[Math.floor(axis.length / 2)].match[0],
                block: axis[Math.floor(axis.length / 2)].block,
                blockIndex: axis[Math.floor(axis.length / 2)].blockIndex,
                proximity: 'right' as const,
              }
            : null;
        })()
      : null);
  const current = normalizePrice(currentHit?.raw, hint);
  fields.current_price = current !== null
    ? buildField({
        key: 'current_price',
        rawValue: currentHit!.raw,
        normalizedValue: current,
        confidence: scoreField({
          ocrConfidence: currentHit!.block.confidence,
          patternStrength: 'positional',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_region', detail: 'Price read from the chart price axis.', ocrBlockIndex: currentHit!.blockIndex }],
        boundingBox: currentHit!.block.boundingBox,
        extractionMethod: 'ocr_region',
        parserVersion: v,
      })
    : missingField('current_price', v, 'No current price label identified.');

  // --- Position state -------------------------------------------------------
  const stateFromType: Record<string, 'open' | 'closed' | null> = {
    chart_with_open_position: 'open',
    position_list: 'open',
    account_history: 'closed',
    closed_result: 'closed',
  };
  const inferredState = stateFromType[type] ?? null;
  const explicitStateHit = findFirst(ctx.ocr, /\b(open|closed)\b/i);
  const explicitState = explicitStateHit ? normalizePositionState(explicitStateHit.match[1]) : null;

  if (explicitState) {
    fields.position_state = buildField({
      key: 'position_state',
      rawValue: explicitStateHit!.match[1],
      normalizedValue: explicitState,
      confidence: scoreField({
        ocrConfidence: explicitStateHit!.block.confidence,
        patternStrength: 'labelled',
        inExpectedRegion: true,
        corroborations: inferredState === explicitState ? 1 : 0,
        degradedImage: degraded,
      }),
      evidence: evidenceFor(explicitStateHit!, 'Open/closed state read from the screen.'),
      extractionMethod: 'ocr_pattern',
      parserVersion: v,
    });
  } else if (inferredState) {
    // Derived from the screen type, so it is `inferred` — not verified.
    fields.position_state = buildField({
      key: 'position_state',
      rawValue: null,
      normalizedValue: inferredState,
      confidence: 0.6,
      evidence: [{ source: 'derivation', detail: `Implied by the ${type.replace(/_/g, ' ')} screen type.` }],
      extractionMethod: 'derived',
      parserVersion: v,
    });
  } else {
    fields.position_state = missingField('position_state', v, 'Open/closed state not shown.');
  }

  // --- Displayed P/L --------------------------------------------------------
  const plHit = valueForLabel(ctx.ocr, /\bprofit\b|\bp\s*\/\s*l\b/i, /[-−+(]?\s*\d[\d.,\s]*\)?/);
  const pl = plHit ? normalizeMoney(plHit.raw, hint) : null;
  fields.displayed_pl = pl
    ? buildField({
        key: 'displayed_pl',
        rawValue: plHit!.raw,
        normalizedValue: pl,
        confidence: scoreField({
          ocrConfidence: plHit!.block.confidence,
          patternStrength: 'labelled',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: [{ source: 'ocr_line', detail: 'Profit column value.', ocrBlockIndex: plHit!.blockIndex }],
        boundingBox: plHit!.block.boundingBox,
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('displayed_pl', v, 'No profit/loss value displayed.');

  // --- Timestamp ------------------------------------------------------------
  const tsHit = findFirst(ctx.ocr, /\b\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}(?::\d{2})?\b/);
  const ts = tsHit ? parseScreenshotTimestamp(tsHit.match[0], ctx.timezone) : null;
  fields.screenshot_timestamp = ts
    ? buildField({
        key: 'screenshot_timestamp',
        rawValue: tsHit!.match[0],
        normalizedValue: ts.iso,
        confidence: scoreField({
          ocrConfidence: tsHit!.block.confidence,
          patternStrength: 'anchored',
          inExpectedRegion: true,
          corroborations: 0,
          degradedImage: degraded,
        }),
        evidence: evidenceFor(tsHit!, 'Timestamp shown on the deal row.'),
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
        // The zone was assumed, so this is not a fully verified instant.
        verificationState: ts.zoneAssumed ? 'inferred' : 'verified_visible',
      })
    : missingField('screenshot_timestamp', v, 'No timestamp visible on screen.');

  // --- Broker / account currency -------------------------------------------
  // Deliberately NOT extracted from a redacted derivative: broker and currency
  // labels usually sit inside the redacted account header. They are recorded as
  // missing rather than guessed.
  const currencyHit = valueForLabel(ctx.ocr, /\b(currency|account currency)\b/i, /\b[A-Z]{3}\b/);
  const currency = currencyHit ? normalizeCurrency(currencyHit.raw) : null;
  fields.account_currency = currency
    ? buildField({
        key: 'account_currency',
        rawValue: currencyHit!.raw,
        normalizedValue: currency,
        confidence: 0.8,
        evidence: [{ source: 'ocr_line', detail: 'Account currency label.', ocrBlockIndex: currencyHit!.blockIndex }],
        extractionMethod: 'ocr_pattern',
        parserVersion: v,
      })
    : missingField('account_currency', v, 'Account currency not visible (often inside a redacted area).');

  fields.broker_label = missingField(
    'broker_label',
    v,
    'Broker name is redacted by default before processing.',
  );

  return fields;
}

export const metaTraderAdapter: PlatformAdapter = {
  id: 'metatrader5',
  displayName: 'MetaTrader 4 / 5',
  parserVersion: MT_PARSER_VERSION,
  knownLimitations: [
    'Only portrait mobile screenshots are tuned; landscape and tablet layouts fall back to loose matching.',
    'Account number, balance, equity and broker name are redacted before extraction, so they are never captured.',
    'The chart price axis is read positionally; if the axis is hidden, current price is recorded as missing.',
    'Multiple open positions on one screen produce a single set of fields — the first row wins and the rest are surfaced for confirmation.',
    'Right-to-left and non-Latin locale builds of MetaTrader are not covered by the label patterns.',
    'Custom broker white-label skins can rename the tab bar, which lowers platform-detection confidence.',
  ],
  detectPlatform,
  detectScreenshotType,
  extractFields,
};
