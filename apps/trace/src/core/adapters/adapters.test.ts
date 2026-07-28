import {
  croppedChart,
  localizedDecimals,
  lowQualityPhoto,
  missingStop,
  missingTarget,
  mtDarkPositions,
  mtHistory,
  mtLightChart,
  multipleEntries,
  tvDarkPosition,
  tvLightChart,
  unsupportedPlatform,
  withNotification,
  type Fixture,
} from '../../../fixtures/screenshots';
import { contextFrom, ocrFromSpecs } from '../../../tests/helpers/ocr';
import { AUTO_ACCEPT_THRESHOLD } from '../confidence';
import type { ParseContext } from '../types';
import { genericAdapter } from './generic';
import { metaTraderAdapter } from './metatrader';
import { PLATFORM_SELECTION_THRESHOLD, processScreenshot, selectAdapter, supportedPlatforms } from './registry';
import { tradingViewAdapter } from './tradingview';

function ctx(fixture: Fixture): ParseContext {
  return contextFrom(
    ocrFromSpecs(fixture.blocks, { width: fixture.imageWidth, height: fixture.imageHeight }),
    { locale: fixture.locale, timezone: fixture.timezone ?? 'UTC' },
  );
}

describe('platform detection', () => {
  it('identifies MetaTrader from the tab bar and S/L, T/P labels', () => {
    const detection = metaTraderAdapter.detectPlatform(ctx(mtLightChart));
    expect(detection.confidence).toBeGreaterThanOrEqual(PLATFORM_SELECTION_THRESHOLD);
    expect(detection.reasons.length).toBeGreaterThan(0);
  });

  it('identifies TradingView from the OHLC legend and exchange notation', () => {
    const detection = tradingViewAdapter.detectPlatform(ctx(tvLightChart));
    expect(detection.confidence).toBeGreaterThanOrEqual(PLATFORM_SELECTION_THRESHOLD);
  });

  it('does not identify TradingView on a MetaTrader screen', () => {
    const detection = tradingViewAdapter.detectPlatform(ctx(mtLightChart));
    expect(detection.confidence).toBeLessThan(PLATFORM_SELECTION_THRESHOLD);
  });

  it('does not identify MetaTrader on a TradingView screen', () => {
    const detection = metaTraderAdapter.detectPlatform(ctx(tvLightChart));
    expect(detection.confidence).toBeLessThan(PLATFORM_SELECTION_THRESHOLD);
  });

  it('falls back to the generic adapter for an unsupported layout', () => {
    const selection = selectAdapter(ctx(unsupportedPlatform));
    expect(selection.fellBack).toBe(true);
    expect(selection.adapter.id).toBe('generic');
  });

  it('falls back rather than guessing on a heavily cropped screenshot', () => {
    // The toolbar and tab bar are gone, so the strongest fingerprints are
    // missing. Guessing here is exactly the failure we want to avoid.
    const selection = selectAdapter(ctx(croppedChart));
    expect(selection.adapter.id).toBe('generic');
  });
});

describe('screenshot type detection', () => {
  const cases: [Fixture, string][] = [
    [mtLightChart, 'chart_with_open_position'],
    [mtDarkPositions, 'position_list'],
    [mtHistory, 'account_history'],
    [tvLightChart, 'chart_pre_decision'],
    [tvDarkPosition, 'chart_with_open_position'],
  ];

  it.each(cases)('classifies %s', (fixture, expected) => {
    const result = processScreenshot(ctx(fixture));
    expect(result.screenshotType.type).toBe(expected);
  });

  it('classifies an unsupported layout as unknown', () => {
    expect(processScreenshot(ctx(unsupportedPlatform)).screenshotType.type).toBe('unknown');
  });

  it('extracts no fields at all from an unknown screen', () => {
    // Extracting from a screen we could not identify is how false records are
    // created, so the pipeline returns an empty field map.
    const result = processScreenshot(ctx(unsupportedPlatform));
    expect(result.fields).toEqual({});
  });
});

describe('MetaTrader extraction', () => {
  it('reads instrument, timeframe, direction, size, entry, stop and target', () => {
    const { fields } = processScreenshot(ctx(mtLightChart));
    expect(fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(fields.timeframe?.normalizedValue).toBe('M15');
    expect(fields.direction?.normalizedValue).toBe('long');
    expect(fields.size?.normalizedValue).toBe(0.1);
    expect(fields.entry_value?.normalizedValue).toBe(1.08451);
    expect(fields.stop_price?.normalizedValue).toBe(1.082);
    expect(fields.target_price?.normalizedValue).toBe(1.089);
  });

  it('keeps the raw text next to the normalized value', () => {
    const { fields } = processScreenshot(ctx(mtLightChart));
    expect(fields.entry_value?.rawValue).toBe('1.08451');
    expect(fields.instrument?.rawValue).toBe('EURUSD');
  });

  it('records the parser version on every field', () => {
    const { fields } = processScreenshot(ctx(mtLightChart));
    for (const field of Object.values(fields)) {
      expect(field?.parserVersion).toMatch(/^metatrader@/);
    }
  });

  it('reads the timestamp and marks it inferred because the zone was assumed', () => {
    const { fields } = processScreenshot(ctx(mtLightChart));
    expect(fields.screenshot_timestamp?.normalizedValue).toBe('2026-05-17T13:32:00.000Z');
    expect(fields.screenshot_timestamp?.verificationState).toBe('inferred');
  });

  it('infers open state from the screen type rather than claiming it was visible', () => {
    const { fields } = processScreenshot(ctx(mtLightChart));
    expect(fields.position_state?.normalizedValue).toBe('open');
    expect(fields.position_state?.verificationState).toBe('inferred');
    expect(fields.position_state?.extractionMethod).toBe('derived');
  });

  it('reads a closed state from the History screen as visible evidence', () => {
    const { fields } = processScreenshot(ctx(mtHistory));
    expect(fields.position_state?.normalizedValue).toBe('closed');
    expect(fields.position_state?.verificationState).toBe('verified_visible');
  });

  it('never captures broker or account fields, which are redacted first', () => {
    const { fields } = processScreenshot(ctx(mtDarkPositions));
    expect(fields.broker_label?.verificationState).toBe('missing');
    expect(fields.broker_label?.normalizedValue).toBeNull();
  });
});

describe('missing fields stay missing', () => {
  it('records a missing target as missing, not zero', () => {
    const { fields } = processScreenshot(ctx(missingTarget));
    expect(fields.target_price?.verificationState).toBe('missing');
    expect(fields.target_price?.normalizedValue).toBeNull();
    expect(fields.target_price?.normalizedValue).not.toBe(0);
    expect(fields.target_price?.confidence).toBe(0);
    // The stop that IS present is still read.
    expect(fields.stop_price?.normalizedValue).toBe(1.268);
  });

  it('records a missing stop as missing, not zero', () => {
    const { fields } = processScreenshot(ctx(missingStop));
    expect(fields.stop_price?.verificationState).toBe('missing');
    expect(fields.stop_price?.normalizedValue).toBeNull();
    expect(fields.target_price?.normalizedValue).toBe(152.5);
  });

  it('explains why a field is missing', () => {
    const { fields } = processScreenshot(ctx(missingTarget));
    expect(fields.target_price?.evidence[0]?.detail).toMatch(/no target/i);
  });
});

describe('localized decimal formatting', () => {
  it('produces the same numbers as the dot-decimal build', () => {
    const german = processScreenshot(ctx(localizedDecimals));
    expect(german.fields.entry_value?.normalizedValue).toBe(1.08451);
    expect(german.fields.stop_price?.normalizedValue).toBe(1.082);
    expect(german.fields.target_price?.normalizedValue).toBe(1.089);
    expect(german.fields.size?.normalizedValue).toBe(0.1);
  });

  it('keeps the raw comma text so the original is preserved', () => {
    const { fields } = processScreenshot(ctx(localizedDecimals));
    expect(fields.entry_value?.rawValue).toBe('1,08451');
  });
});

describe('multiple entries', () => {
  it('does not average or merge several entries into one value', () => {
    const { fields } = processScreenshot(ctx(multipleEntries));
    const entry = fields.entry_value?.normalizedValue as number | null;
    // Whatever it picks must be one of the values actually on screen.
    expect([1.08451, 1.0838, 1.0831]).toContain(entry);
  });

  it('flags the limitation so the user knows other rows exist', () => {
    const result = processScreenshot(ctx(multipleEntries));
    expect(result.limitations.join(' ')).toMatch(/multiple open positions/i);
  });
});

describe('degraded images', () => {
  it('lowers confidence below auto-accept for a photo of a screen', () => {
    const { fields } = processScreenshot(ctx(lowQualityPhoto));
    expect(fields.instrument?.confidence).toBeLessThan(AUTO_ACCEPT_THRESHOLD);
    // The value is still offered, it just has to be confirmed.
    expect(fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(fields.instrument?.verificationState).toBe('inferred');
  });

  it('does not crash and does not fabricate values', () => {
    const result = processScreenshot(ctx(lowQualityPhoto));
    expect(result.fields.displayed_pl?.normalizedValue ?? null).toBeNull();
  });
});

describe('TradingView extraction', () => {
  it('reads instrument, timeframe and the legend close price', () => {
    const { fields } = processScreenshot(ctx(tvLightChart));
    expect(fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(fields.timeframe?.normalizedValue).toBe('M15');
    expect(fields.current_price?.normalizedValue).toBe(1.08477);
  });

  it('records broker-only fields as missing with a structural explanation', () => {
    const { fields } = processScreenshot(ctx(tvLightChart));
    for (const key of ['size', 'displayed_pl', 'position_state', 'account_currency'] as const) {
      expect(fields[key]?.verificationState).toBe('missing');
      expect(fields[key]?.normalizedValue).toBeNull();
    }
    expect(fields.size?.evidence[0]?.detail).toMatch(/do not display/i);
  });

  it('reads entry, target and stop from a position drawing tool', () => {
    const { fields } = processScreenshot(ctx(tvDarkPosition));
    expect(fields.instrument?.normalizedValue).toBe('XAUUSD');
    expect(fields.entry_value?.normalizedValue).toBe(2338.4);
    expect(fields.target_price?.normalizedValue).toBe(2352);
    expect(fields.stop_price?.normalizedValue).toBe(2330);
    expect(fields.direction?.normalizedValue).toBe('long');
  });

  it('does not invent an entry on a plain chart', () => {
    const { fields } = processScreenshot(ctx(tvLightChart));
    expect(fields.entry_value?.verificationState).toBe('missing');
  });
});

describe('generic adapter', () => {
  it('never produces an auto-accepted field', () => {
    const result = genericAdapter.extractFields(ctx(unsupportedPlatform), 'unknown');
    for (const field of Object.values(result)) {
      if (field && field.normalizedValue !== null) {
        expect(field.verificationState).not.toBe('verified_visible');
        expect(field.confidence).toBeLessThan(AUTO_ACCEPT_THRESHOLD);
      }
    }
  });

  it('never claims a supported screenshot type', () => {
    expect(genericAdapter.detectScreenshotType(ctx(unsupportedPlatform)).type).toBe('unknown');
    expect(genericAdapter.detectScreenshotType(ctx(mtLightChart)).type).toBe('unknown');
  });

  it('records everything except instrument and timeframe as missing', () => {
    const fields = genericAdapter.extractFields(ctx(unsupportedPlatform), 'unknown');
    for (const key of ['entry_value', 'stop_price', 'target_price', 'direction', 'size'] as const) {
      expect(fields[key]?.verificationState).toBe('missing');
    }
  });
});

describe('plausibility penalties', () => {
  it('marks a stop on the wrong side of entry as conflicting', () => {
    const ocr = ocrFromSpecs([
      ['EURUSD', 0.06, 0.2, 0.18, 0.022, 0.95],
      ['buy 0.10', 0.3, 0.2, 0.16, 0.022, 0.95],
      ['1.08000', 0.55, 0.2, 0.16, 0.022, 0.95],
      ['S/L 1.09000', 0.06, 0.23, 0.24, 0.018, 0.95],
      ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
      ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
      ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
    ]);
    const { fields } = processScreenshot(contextFrom(ocr));
    expect(fields.stop_price?.verificationState).toBe('conflicting');
    expect(fields.stop_price?.confidence).toBeLessThanOrEqual(0.4);
    // The value is preserved — we do not delete what was on screen.
    expect(fields.stop_price?.normalizedValue).toBe(1.09);
  });
});

describe('robustness', () => {
  it('does not throw on an empty OCR result', () => {
    const result = processScreenshot(contextFrom(ocrFromSpecs([])));
    expect(result.screenshotType.type).toBe('unknown');
    expect(result.fields).toEqual({});
  });

  it('does not throw on a zero-sized image', () => {
    const ocr = ocrFromSpecs([['x', 0, 0, 0, 0]], { width: 0, height: 0 });
    expect(() => processScreenshot(contextFrom(ocr))).not.toThrow();
  });

  it('does not throw on pathological text', () => {
    const ocr = ocrFromSpecs([
      [' �'.repeat(50), 0, 0, 1, 0.02],
      ['9'.repeat(500), 0, 0.1, 1, 0.02],
    ]);
    expect(() => processScreenshot(contextFrom(ocr))).not.toThrow();
  });
});

describe('supportedPlatforms', () => {
  it('reports every adapter with its documented limitations', () => {
    const platforms = supportedPlatforms();
    expect(platforms.map((p) => p.id)).toEqual(['metatrader5', 'tradingview', 'generic']);
    for (const platform of platforms) {
      expect(platform.knownLimitations.length).toBeGreaterThan(0);
      expect(platform.parserVersion).toMatch(/@/);
    }
  });
});

describe('notification fixture parses without leaking into fields', () => {
  it('does not put notification text into any extracted field', () => {
    const { fields } = processScreenshot(ctx(withNotification));
    const values = Object.values(fields)
      .map((f) => `${f?.rawValue ?? ''} ${String(f?.normalizedValue ?? '')}`)
      .join(' ');
    expect(values).not.toMatch(/whatsapp|are you free|example\.com|50123456/i);
  });
});
