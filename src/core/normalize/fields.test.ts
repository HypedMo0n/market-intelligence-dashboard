import type { ExtractedField } from '../types';
import {
  buildField,
  mergeFieldCandidates,
  missingField,
  normalizeCurrency,
  normalizeDirection,
  normalizeMoney,
  normalizePositionState,
  normalizePrice,
  normalizeSize,
} from './fields';

const V = 'test@1';

describe('normalizeDirection', () => {
  it('maps long and short words', () => {
    expect(normalizeDirection('Buy')).toBe('long');
    expect(normalizeDirection('LONG')).toBe('long');
    expect(normalizeDirection('sell')).toBe('short');
    expect(normalizeDirection('Short')).toBe('short');
  });

  it('handles localized words', () => {
    expect(normalizeDirection('compra')).toBe('long');
    expect(normalizeDirection('verkauf')).toBe('short');
  });

  it('handles pending-order variants', () => {
    expect(normalizeDirection('buy limit')).toBe('long');
    expect(normalizeDirection('sell stop')).toBe('short');
  });

  it('does not match a direction word inside another word', () => {
    // `bestseller` contains "sell" but is not a direction.
    expect(normalizeDirection('bestseller')).toBeNull();
  });

  it('returns null rather than guessing', () => {
    expect(normalizeDirection(null)).toBeNull();
    expect(normalizeDirection('')).toBeNull();
    expect(normalizeDirection('maybe')).toBeNull();
  });
});

describe('normalizePositionState', () => {
  it('reads open and closed', () => {
    expect(normalizePositionState('Open')).toBe('open');
    expect(normalizePositionState('CLOSED')).toBe('closed');
    expect(normalizePositionState('History')).toBe('closed');
  });

  it('returns null when neither is stated', () => {
    expect(normalizePositionState('pending')).toBeNull();
    expect(normalizePositionState(null)).toBeNull();
  });
});

describe('normalizeCurrency', () => {
  it('accepts ISO codes and symbols', () => {
    expect(normalizeCurrency('usd')).toBe('USD');
    expect(normalizeCurrency('$')).toBe('USD');
    expect(normalizeCurrency('€')).toBe('EUR');
  });

  it('rejects non-currencies', () => {
    expect(normalizeCurrency('XYZ')).toBeNull();
    expect(normalizeCurrency(null)).toBeNull();
  });
});

describe('normalizeMoney', () => {
  it('parses a signed amount with a symbol', () => {
    expect(normalizeMoney('-$12.40')).toEqual({ amount: -12.4, currency: 'USD' });
  });

  it('parses parentheses as negative', () => {
    expect(normalizeMoney('(85.20)')).toEqual({ amount: -85.2, currency: null });
  });

  it('reads a trailing ISO code', () => {
    expect(normalizeMoney('1 234,50 EUR', 'comma')).toEqual({ amount: 1234.5, currency: 'EUR' });
  });

  it('leaves currency null when not displayed', () => {
    // We never fall back to the account currency: that would present an
    // inference as something read from the screen.
    expect(normalizeMoney('12.40')).toEqual({ amount: 12.4, currency: null });
  });

  it('returns null for unparseable input', () => {
    expect(normalizeMoney('n/a')).toBeNull();
    expect(normalizeMoney(null)).toBeNull();
  });
});

describe('normalizeSize', () => {
  it('parses lot sizes', () => {
    expect(normalizeSize('0.01')).toBe(0.01);
    expect(normalizeSize('1.50')).toBe(1.5);
    expect(normalizeSize('10')).toBe(10);
  });

  it('strips surrounding text', () => {
    expect(normalizeSize('0.10 lots')).toBe(0.1);
  });

  it('rejects zero, negative and implausible sizes', () => {
    expect(normalizeSize('0')).toBeNull();
    expect(normalizeSize('-1')).toBeNull();
    expect(normalizeSize('999999')).toBeNull();
  });
});

describe('normalizePrice', () => {
  it('parses prices', () => {
    expect(normalizePrice('1.08451')).toBe(1.08451);
    expect(normalizePrice('2 345,60', 'comma')).toBe(2345.6);
  });

  it('rejects zero as a price', () => {
    // A price of exactly zero is never a quote — it is a failed read.
    expect(normalizePrice('0')).toBeNull();
    expect(normalizePrice('0.00')).toBeNull();
  });

  it('returns null for unparseable input', () => {
    expect(normalizePrice('--')).toBeNull();
    expect(normalizePrice(null)).toBeNull();
  });
});

describe('buildField', () => {
  it('marks a read value as verified_visible', () => {
    const f = buildField({
      key: 'entry_value',
      rawValue: '1.08451',
      normalizedValue: 1.08451,
      confidence: 0.9,
      evidence: [{ source: 'ocr_line', detail: 'read' }],
      extractionMethod: 'ocr_pattern',
      parserVersion: V,
    });
    expect(f.verificationState).toBe('verified_visible');
    expect(f.confidence).toBe(0.9);
  });

  it('marks user input as user_confirmed', () => {
    const f = buildField({
      key: 'instrument',
      rawValue: 'EURUSD',
      normalizedValue: 'EURUSD',
      confidence: 1,
      evidence: [{ source: 'user', detail: 'typed' }],
      extractionMethod: 'user_input',
      parserVersion: V,
    });
    expect(f.verificationState).toBe('user_confirmed');
  });

  it('marks a derived value as inferred', () => {
    const f = buildField({
      key: 'position_state',
      rawValue: null,
      normalizedValue: 'open',
      confidence: 0.6,
      evidence: [{ source: 'derivation', detail: 'from screen type' }],
      extractionMethod: 'derived',
      parserVersion: V,
    });
    expect(f.verificationState).toBe('inferred');
  });

  it('never converts a null value into zero', () => {
    const f = buildField({
      key: 'stop_price',
      rawValue: '',
      normalizedValue: null,
      confidence: 0.9,
      evidence: [],
      extractionMethod: 'ocr_pattern',
      parserVersion: V,
    });
    expect(f.normalizedValue).toBeNull();
    expect(f.normalizedValue).not.toBe(0);
    expect(f.verificationState).toBe('missing');
    expect(f.confidence).toBe(0);
    expect(f.extractionMethod).toBe('none');
  });

  it('clamps confidence into 0..1', () => {
    const over = buildField({
      key: 'size', rawValue: '1', normalizedValue: 1, confidence: 5,
      evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
    });
    expect(over.confidence).toBe(1);
  });
});

describe('missingField', () => {
  it('produces an explicitly missing field with a reason', () => {
    const f = missingField('target_price', V, 'No target visible.');
    expect(f.normalizedValue).toBeNull();
    expect(f.rawValue).toBeNull();
    expect(f.confidence).toBe(0);
    expect(f.verificationState).toBe('missing');
    expect(f.evidence[0].detail).toBe('No target visible.');
  });
});

describe('mergeFieldCandidates', () => {
  const make = (value: number | null, confidence: number, state: ExtractedField['verificationState'] = 'verified_visible'): ExtractedField<number> => ({
    key: 'entry_value',
    rawValue: value === null ? null : String(value),
    normalizedValue: value,
    confidence,
    evidence: [{ source: 'ocr_line', detail: `read ${value}` }],
    verificationState: state,
    extractionMethod: 'ocr_pattern',
    parserVersion: V,
  });

  it('prefers the candidate that has a value', () => {
    expect(mergeFieldCandidates(make(null, 0), make(1.5, 0.7)).normalizedValue).toBe(1.5);
    expect(mergeFieldCandidates(make(1.5, 0.7), make(null, 0)).normalizedValue).toBe(1.5);
  });

  it('raises confidence when two reads agree', () => {
    const merged = mergeFieldCandidates(make(1.5, 0.7), make(1.5, 0.6));
    expect(merged.normalizedValue).toBe(1.5);
    expect(merged.confidence).toBeCloseTo(0.8);
    expect(merged.evidence).toHaveLength(2);
  });

  it('never exceeds full confidence when agreeing', () => {
    expect(mergeFieldCandidates(make(1.5, 0.98), make(1.5, 0.97)).confidence).toBe(1);
  });

  it('produces a conflict that retains both candidates', () => {
    const merged = mergeFieldCandidates(make(1.5, 0.8), make(1.6, 0.6));
    expect(merged.verificationState).toBe('conflicting');
    expect(merged.confidence).toBeLessThanOrEqual(0.5);
    expect(merged.conflictingCandidates).toHaveLength(2);
    expect(merged.conflictingCandidates!.map((c) => c.normalizedValue).sort()).toEqual([1.5, 1.6]);
  });

  it('lets a user-confirmed value win outright', () => {
    const user = make(1.7, 1, 'user_confirmed');
    const merged = mergeFieldCandidates(make(1.5, 0.95), user);
    expect(merged.normalizedValue).toBe(1.7);
    expect(merged.verificationState).toBe('user_confirmed');
  });
});
