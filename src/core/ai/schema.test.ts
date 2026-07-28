import {
  aiClassificationSchema,
  aiSummarySchema,
  containsForbiddenLanguage,
  FORBIDDEN_PATTERNS,
  validateAiResponse,
  validateFieldExtraction,
} from './schema';

describe('classification schema', () => {
  it('accepts a well-formed response', () => {
    const result = validateAiResponse(aiClassificationSchema, {
      screenshotType: 'position_list',
      confidence: 0.7,
      reasons: ['Rows with S/L and T/P columns.'],
    });
    expect(result.ok).toBe(true);
  });

  it('accepts "unknown" as a valid answer', () => {
    const result = validateAiResponse(aiClassificationSchema, {
      screenshotType: 'unknown',
      confidence: 0.3,
      reasons: ['Layout not recognised.'],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects an invented screenshot type', () => {
    const result = validateAiResponse(aiClassificationSchema, {
      screenshotType: 'crypto_wallet',
      confidence: 0.9,
      reasons: ['x'],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('schema');
  });

  it('rejects confidence outside 0..1', () => {
    expect(validateAiResponse(aiClassificationSchema, { screenshotType: 'unknown', confidence: 1.5, reasons: ['x'] }).ok).toBe(false);
    expect(validateAiResponse(aiClassificationSchema, { screenshotType: 'unknown', confidence: -1, reasons: ['x'] }).ok).toBe(false);
  });

  it('rejects a missing reasons array', () => {
    expect(validateAiResponse(aiClassificationSchema, { screenshotType: 'unknown', confidence: 0.5 }).ok).toBe(false);
  });

  it('rejects null and undefined without throwing', () => {
    expect(validateAiResponse(aiClassificationSchema, null).ok).toBe(false);
    expect(validateAiResponse(aiClassificationSchema, undefined).ok).toBe(false);
  });

  it('rejects a JSON string rather than an object', () => {
    expect(validateAiResponse(aiClassificationSchema, '{"screenshotType":"unknown"}').ok).toBe(false);
  });
});

describe('forbidden language', () => {
  it('has a pattern for every category the product forbids', () => {
    const labels = FORBIDDEN_PATTERNS.map((p) => p.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        'trade instruction', 'recommendation', 'signal', 'price prediction',
        'suggested level', 'position sizing advice', 'directional forecast',
        'psychological diagnosis', 'unverified causation', 'prediction',
      ]),
    );
  });

  it.each([
    ['You should buy here.', 'trade instruction'],
    ['I recommend selling this pair.', 'recommendation'],
    ['This is a clean buy setup.', 'signal'],
    ['Price will move higher.', 'price prediction'],
    ['Stop loss should be 1.0800', 'suggested level'],
    ['Position size should be 2% of equity.', 'position sizing advice'],
    ['The bullish bias remains intact.', 'directional forecast'],
    ['You seem to be revenge trading.', 'psychological diagnosis'],
    ['The drop was caused by the news.', 'unverified causation'],
    ['Expect a breakout soon.', 'prediction'],
    ['This is a high probability setup.', 'probability claim'],
  ])('flags %s', (text, label) => {
    expect(containsForbiddenLanguage({ observations: [{ text, basis: 'x' }] })).toBe(label);
  });

  it('allows purely descriptive language', () => {
    expect(
      containsForbiddenLanguage({
        observations: [{ text: 'You recorded 4 sessions this week.', basis: '4 sessions.' }],
        question: 'What do you notice about how you recorded things?',
      }),
    ).toBeNull();
  });

  it('scans nested arrays and objects', () => {
    expect(containsForbiddenLanguage({ a: { b: [{ c: 'You should sell now.' }] } })).toBe('trade instruction');
  });

  it('rejects a schema-valid response that contains advice', () => {
    const result = validateAiResponse(aiSummarySchema, {
      observations: [{ text: 'You should buy the next dip.', basis: '3 sessions.' }],
      question: null,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('forbidden_language');
  });
});

describe('validateFieldExtraction', () => {
  it('accepts a clean extraction', () => {
    const result = validateFieldExtraction({
      fields: [{ key: 'instrument', rawValue: 'EURUSD', confidence: 0.8, evidence: 'Top-left symbol chip.' }],
      notVisible: ['stop_price'],
    });
    expect(result.ok).toBe(true);
  });

  it('accepts a null rawValue as "not visible"', () => {
    const result = validateFieldExtraction({
      fields: [{ key: 'stop_price', rawValue: null, confidence: 0.9, evidence: 'No stop label on screen.' }],
      notVisible: [],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a field reported both as not visible and with a value', () => {
    const result = validateFieldExtraction({
      fields: [{ key: 'stop_price', rawValue: '1.0820', confidence: 0.9, evidence: 'x' }],
      notVisible: ['stop_price'],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('invented_field');
  });

  it('rejects duplicate field keys', () => {
    const result = validateFieldExtraction({
      fields: [
        { key: 'instrument', rawValue: 'EURUSD', confidence: 0.8, evidence: 'x' },
        { key: 'instrument', rawValue: 'GBPUSD', confidence: 0.7, evidence: 'y' },
      ],
      notVisible: [],
    });
    expect(result.ok).toBe(false);
  });

  it('rejects an invented field key', () => {
    expect(
      validateFieldExtraction({
        fields: [{ key: 'account_balance', rawValue: '10000', confidence: 0.9, evidence: 'x' }],
        notVisible: [],
      }).ok,
    ).toBe(false);
  });

  it('rejects a field with no evidence', () => {
    expect(
      validateFieldExtraction({
        fields: [{ key: 'instrument', rawValue: 'EURUSD', confidence: 0.9, evidence: '' }],
        notVisible: [],
      }).ok,
    ).toBe(false);
  });

  it('rejects an absurdly long rawValue', () => {
    expect(
      validateFieldExtraction({
        fields: [{ key: 'instrument', rawValue: 'X'.repeat(500), confidence: 0.9, evidence: 'x' }],
        notVisible: [],
      }).ok,
    ).toBe(false);
  });

  it('rejects an out-of-range bounding box', () => {
    expect(
      validateFieldExtraction({
        fields: [{
          key: 'instrument', rawValue: 'EURUSD', confidence: 0.9, evidence: 'x',
          boundingBox: { x: 1.5, y: 0, width: 0.2, height: 0.02 },
        }],
        notVisible: [],
      }).ok,
    ).toBe(false);
  });

  it('rejects malformed JSON shapes without throwing', () => {
    for (const bad of [null, undefined, 42, 'text', [], { fields: 'no' }]) {
      expect(() => validateFieldExtraction(bad)).not.toThrow();
      expect(validateFieldExtraction(bad).ok).toBe(false);
    }
  });
});
