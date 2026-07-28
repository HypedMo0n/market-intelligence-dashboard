import type { ExtractedField, FieldMap } from '../types';
import { buildField, missingField } from '../normalize/fields';
import {
  AUTO_ACCEPT_THRESHOLD,
  bandForField,
  checkPlausibility,
  needsConfirmation,
  scoreField,
  stateForScore,
  summariseConfidence,
} from './index';

const V = 'test@1';

const field = (
  key: ExtractedField['key'],
  value: unknown,
  confidence: number,
  state?: ExtractedField['verificationState'],
): ExtractedField =>
  buildField({
    key,
    rawValue: value === null ? null : String(value),
    normalizedValue: value,
    confidence,
    evidence: [{ source: 'ocr_line', detail: 'read' }],
    extractionMethod: 'ocr_pattern',
    parserVersion: V,
    verificationState: state,
  });

describe('scoreField', () => {
  it('scores an anchored, in-region, clean read highly', () => {
    const score = scoreField({
      ocrConfidence: 0.95,
      patternStrength: 'anchored',
      inExpectedRegion: true,
      corroborations: 0,
    });
    expect(score).toBeGreaterThanOrEqual(AUTO_ACCEPT_THRESHOLD);
  });

  it('scores a loose match below auto-accept', () => {
    const score = scoreField({
      patternStrength: 'loose',
      inExpectedRegion: true,
      corroborations: 0,
    });
    expect(score).toBeLessThan(AUTO_ACCEPT_THRESHOLD);
  });

  it('penalises being outside the expected region', () => {
    const inRegion = scoreField({ patternStrength: 'labelled', inExpectedRegion: true, corroborations: 0 });
    const outRegion = scoreField({ patternStrength: 'labelled', inExpectedRegion: false, corroborations: 0 });
    expect(outRegion).toBeLessThan(inRegion);
  });

  it('penalises a degraded image', () => {
    const clean = scoreField({ patternStrength: 'anchored', inExpectedRegion: true, corroborations: 0 });
    const degraded = scoreField({ patternStrength: 'anchored', inExpectedRegion: true, corroborations: 0, degradedImage: true });
    expect(degraded).toBeLessThan(clean);
  });

  it('penalises AI-sourced values', () => {
    const parser = scoreField({ patternStrength: 'anchored', inExpectedRegion: true, corroborations: 0 });
    const ai = scoreField({ patternStrength: 'anchored', inExpectedRegion: true, corroborations: 0, fromAiFallback: true });
    expect(ai).toBeLessThan(parser);
  });

  it('rewards corroboration with diminishing returns', () => {
    const one = scoreField({ patternStrength: 'positional', inExpectedRegion: true, corroborations: 1 });
    const two = scoreField({ patternStrength: 'positional', inExpectedRegion: true, corroborations: 2 });
    const three = scoreField({ patternStrength: 'positional', inExpectedRegion: true, corroborations: 3 });
    expect(two - one).toBeGreaterThan(0);
    expect(three - two).toBeLessThan(two - one);
  });

  it('always keeps an implausible value below auto-accept', () => {
    const score = scoreField({
      ocrConfidence: 1,
      patternStrength: 'anchored',
      inExpectedRegion: true,
      corroborations: 3,
      implausible: true,
    });
    expect(score).toBeLessThan(AUTO_ACCEPT_THRESHOLD);
  });

  it('clamps to 0..1 for nonsense inputs', () => {
    expect(scoreField({ ocrConfidence: NaN, patternStrength: 'anchored', inExpectedRegion: true, corroborations: 0 })).toBeGreaterThanOrEqual(0);
    expect(scoreField({ ocrConfidence: 99, patternStrength: 'anchored', inExpectedRegion: true, corroborations: 99 })).toBeLessThanOrEqual(1);
  });
});

describe('stateForScore', () => {
  it('is missing when there is no value, regardless of score', () => {
    expect(stateForScore(0.99, false)).toBe('missing');
  });

  it('is verified above the threshold and inferred below it', () => {
    expect(stateForScore(0.9, true)).toBe('verified_visible');
    expect(stateForScore(0.5, true)).toBe('inferred');
  });

  it('never downgrades a user-confirmed or conflicting state', () => {
    expect(stateForScore(0.1, true, 'user_confirmed')).toBe('user_confirmed');
    expect(stateForScore(0.99, true, 'conflicting')).toBe('conflicting');
  });
});

describe('needsConfirmation', () => {
  it('never asks about a user-confirmed field', () => {
    expect(needsConfirmation(field('instrument', 'EURUSD', 0.1, 'user_confirmed'))).toBe(false);
  });

  it('always asks about a conflict', () => {
    expect(needsConfirmation(field('entry_value', 1.5, 0.9, 'conflicting'))).toBe(true);
  });

  it('does not ask about a missing field — missing is a valid resting state', () => {
    expect(needsConfirmation(missingField('stop_price', V, 'not visible'))).toBe(false);
  });

  it('asks below the auto-accept threshold', () => {
    expect(needsConfirmation(field('entry_value', 1.5, 0.5))).toBe(true);
    expect(needsConfirmation(field('entry_value', 1.5, 0.95))).toBe(false);
  });
});

describe('bandForField', () => {
  it('collapses to three buckets', () => {
    expect(bandForField(field('instrument', 'EURUSD', 0.95))).toBe('verified');
    expect(bandForField(field('instrument', 'EURUSD', 1, 'user_confirmed'))).toBe('verified');
    expect(bandForField(field('instrument', 'EURUSD', 0.5))).toBe('needs_confirmation');
    expect(bandForField(missingField('instrument', V, 'x'))).toBe('missing');
  });
});

describe('summariseConfidence', () => {
  it('counts each state', () => {
    const fields: FieldMap = {
      instrument: field('instrument', 'EURUSD', 0.95),
      direction: field('direction', 'long', 0.5),
      stop_price: missingField('stop_price', V, 'not shown'),
      entry_value: field('entry_value', 1.5, 0.4, 'conflicting'),
    };
    const s = summariseConfidence(fields);
    expect(s.verifiedCount).toBe(1);
    expect(s.missingCount).toBe(1);
    expect(s.conflictingCount).toBe(1);
    expect(s.needsConfirmationCount).toBe(2);
  });

  it('orders the confirmation queue by priority, instrument first', () => {
    const fields: FieldMap = {
      size: field('size', 0.1, 0.5),
      instrument: field('instrument', 'EURUSD', 0.5),
      direction: field('direction', 'long', 0.5),
    };
    expect(summariseConfidence(fields).confirmationQueue).toEqual(['instrument', 'direction', 'size']);
  });

  it('does not penalise a missing optional field', () => {
    const withOptionalMissing = summariseConfidence({
      instrument: field('instrument', 'EURUSD', 0.95),
      direction: field('direction', 'long', 0.95),
      stop_price: missingField('stop_price', V, 'not shown'),
    });
    const withoutIt = summariseConfidence({
      instrument: field('instrument', 'EURUSD', 0.95),
      direction: field('direction', 'long', 0.95),
    });
    expect(withOptionalMissing.overall).toBeCloseTo(withoutIt.overall);
  });

  it('does penalise a missing required field', () => {
    const missingRequired = summariseConfidence({
      instrument: missingField('instrument', V, 'not shown'),
      direction: field('direction', 'long', 0.95),
    });
    expect(missingRequired.overall).toBeLessThan(0.6);
  });

  it('returns zero for an empty field map', () => {
    expect(summariseConfidence({}).overall).toBe(0);
  });
});

describe('checkPlausibility', () => {
  it('flags a long stop at or above entry', () => {
    const issues = checkPlausibility({
      direction: field('direction', 'long', 1),
      entry_value: field('entry_value', 1.08, 1),
      stop_price: field('stop_price', 1.09, 1),
    });
    expect(issues.map((i) => i.key)).toContain('stop_price');
  });

  it('flags a short target above entry', () => {
    const issues = checkPlausibility({
      direction: field('direction', 'short', 1),
      entry_value: field('entry_value', 1.08, 1),
      target_price: field('target_price', 1.09, 1),
    });
    expect(issues.map((i) => i.key)).toContain('target_price');
  });

  it('accepts a coherent long setup', () => {
    expect(
      checkPlausibility({
        direction: field('direction', 'long', 1),
        entry_value: field('entry_value', 1.08, 1),
        stop_price: field('stop_price', 1.07, 1),
        target_price: field('target_price', 1.1, 1),
      }),
    ).toEqual([]);
  });

  it('flags an implausible order-of-magnitude gap', () => {
    const issues = checkPlausibility({
      entry_value: field('entry_value', 1.08, 1),
      current_price: field('current_price', 108, 1),
    });
    expect(issues.map((i) => i.key)).toContain('current_price');
  });

  it('says nothing when the inputs are missing', () => {
    expect(checkPlausibility({ entry_value: missingField('entry_value', V, 'x') })).toEqual([]);
  });
});
