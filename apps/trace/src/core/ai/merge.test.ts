import { AUTO_ACCEPT_THRESHOLD } from '../confidence';
import { buildField, missingField } from '../normalize/fields';
import type { FieldMap } from '../types';
import { mergeAiCandidates } from './merge';
import type { AiFieldExtraction } from './schema';

const V = 'metatrader@2026.07.1';

const deterministic = (): FieldMap => ({
  instrument: buildField({
    key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.95,
    evidence: [], extractionMethod: 'ocr_region', parserVersion: V,
  }),
  entry_value: buildField({
    key: 'entry_value', rawValue: '1.084', normalizedValue: 1.084, confidence: 0.5,
    evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
  }),
  stop_price: missingField('stop_price', V, 'not visible'),
});

const ai = (fields: AiFieldExtraction['fields'], notVisible: AiFieldExtraction['notVisible'] = []): AiFieldExtraction => ({
  fields,
  notVisible,
});

const options = { platform: 'metatrader5' as const, timezone: 'UTC', parserVersion: V };

describe('mergeAiCandidates', () => {
  it('fills a missing field as inferred, never as verified', () => {
    const result = mergeAiCandidates(
      deterministic(),
      ai([{ key: 'stop_price', rawValue: '1.0820', confidence: 0.9, evidence: 'Read from the S/L row.' }]),
      options,
    );
    expect(result.filledKeys).toContain('stop_price');
    expect(result.fields.stop_price?.normalizedValue).toBe(1.082);
    expect(result.fields.stop_price?.verificationState).toBe('inferred');
    expect(result.fields.stop_price?.extractionMethod).toBe('ai_fallback');
  });

  it('caps AI confidence below auto-accept so it is always confirmed', () => {
    const result = mergeAiCandidates(
      deterministic(),
      ai([{ key: 'stop_price', rawValue: '1.0820', confidence: 1, evidence: 'x' }]),
      options,
    );
    expect(result.fields.stop_price!.confidence).toBeLessThan(AUTO_ACCEPT_THRESHOLD);
  });

  it('never overrides a high-confidence deterministic read', () => {
    const result = mergeAiCandidates(
      deterministic(),
      ai([{ key: 'instrument', rawValue: 'GBPUSD', confidence: 0.99, evidence: 'x' }]),
      options,
    );
    expect(result.fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(result.rejected.map((r) => r.key)).toContain('instrument');
  });

  it('never overrides a user-confirmed value', () => {
    const fields = deterministic();
    fields.entry_value!.verificationState = 'user_confirmed';
    const result = mergeAiCandidates(
      fields,
      ai([{ key: 'entry_value', rawValue: '1.0999', confidence: 0.99, evidence: 'x' }]),
      options,
    );
    expect(result.fields.entry_value?.normalizedValue).toBe(1.084);
    expect(result.rejected.find((r) => r.key === 'entry_value')?.reason).toMatch(/already confirmed/i);
  });

  it('produces a conflict when it disagrees with a low-confidence read', () => {
    const result = mergeAiCandidates(
      deterministic(),
      ai([{ key: 'entry_value', rawValue: '1.08451', confidence: 0.8, evidence: 'x' }]),
      options,
    );
    expect(result.conflictedKeys).toContain('entry_value');
    expect(result.fields.entry_value?.verificationState).toBe('conflicting');
    // Both readings are preserved for the user to choose between.
    expect(result.fields.entry_value?.conflictingCandidates).toHaveLength(2);
  });

  it('rejects a field the platform structurally cannot show', () => {
    const result = mergeAiCandidates(
      { size: missingField('size', 'tradingview@2026.07.1', 'TradingView charts do not display size.') },
      ai([{ key: 'size', rawValue: '0.10', confidence: 0.9, evidence: 'x' }]),
      { ...options, platform: 'tradingview' },
    );
    expect(result.fields.size?.normalizedValue).toBeNull();
    expect(result.rejected.find((r) => r.key === 'size')?.reason).toMatch(/do not display/i);
  });

  it('rejects a candidate whose value cannot be normalized', () => {
    const result = mergeAiCandidates(
      deterministic(),
      ai([{ key: 'stop_price', rawValue: 'about one oh eight', confidence: 0.9, evidence: 'x' }]),
      options,
    );
    expect(result.fields.stop_price?.normalizedValue).toBeNull();
    expect(result.rejected.map((r) => r.key)).toContain('stop_price');
  });

  it('rejects a price of zero rather than storing it', () => {
    const result = mergeAiCandidates(
      deterministic(),
      ai([{ key: 'stop_price', rawValue: '0.00', confidence: 0.9, evidence: 'x' }]),
      options,
    );
    expect(result.fields.stop_price?.normalizedValue).toBeNull();
  });

  it('records that the model also could not see a missing field', () => {
    const result = mergeAiCandidates(deterministic(), ai([], ['stop_price']), options);
    expect(result.fields.stop_price?.verificationState).toBe('missing');
    expect(result.fields.stop_price?.evidence.map((e) => e.detail).join(' ')).toMatch(/also could not see/i);
  });

  it('does not mutate the input field map', () => {
    const input = deterministic();
    const snapshot = JSON.stringify(input);
    mergeAiCandidates(input, ai([{ key: 'stop_price', rawValue: '1.0820', confidence: 0.9, evidence: 'x' }]), options);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('normalizes every supported field kind', () => {
    const result = mergeAiCandidates(
      {},
      ai([
        { key: 'instrument', rawValue: 'OANDA:EURUSD', confidence: 0.7, evidence: 'x' },
        { key: 'timeframe', rawValue: '240', confidence: 0.7, evidence: 'x' },
        { key: 'direction', rawValue: 'Sell', confidence: 0.7, evidence: 'x' },
        { key: 'position_state', rawValue: 'Closed', confidence: 0.7, evidence: 'x' },
        { key: 'account_currency', rawValue: 'usd', confidence: 0.7, evidence: 'x' },
        { key: 'size', rawValue: '0.10', confidence: 0.7, evidence: 'x' },
        { key: 'displayed_pl', rawValue: '-12.40 USD', confidence: 0.7, evidence: 'x' },
        { key: 'screenshot_timestamp', rawValue: '2026.05.17 14:32', confidence: 0.7, evidence: 'x' },
      ]),
      options,
    );
    expect(result.fields.instrument?.normalizedValue).toBe('EURUSD');
    expect(result.fields.timeframe?.normalizedValue).toBe('H4');
    expect(result.fields.direction?.normalizedValue).toBe('short');
    expect(result.fields.position_state?.normalizedValue).toBe('closed');
    expect(result.fields.account_currency?.normalizedValue).toBe('USD');
    expect(result.fields.size?.normalizedValue).toBe(0.1);
    expect(result.fields.displayed_pl?.normalizedValue).toEqual({ amount: -12.4, currency: 'USD' });
    expect(result.fields.screenshot_timestamp?.normalizedValue).toBe('2026-05-17T14:32:00.000Z');
  });

  it('handles an empty AI response', () => {
    const result = mergeAiCandidates(deterministic(), ai([]), options);
    expect(result.filledKeys).toEqual([]);
    expect(result.conflictedKeys).toEqual([]);
  });
});
