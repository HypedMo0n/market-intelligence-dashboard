import { buildField } from '../normalize/fields';
import type { ExtractedField } from '../types';
import {
  applyRules,
  CONTRADICTION_LIMIT,
  deactivateRule,
  parserFamily,
  recordApplication,
  recordContradiction,
  ruleFromCorrection,
  ruleKey,
  smartDefault,
  upsertRule,
  type UserRule,
} from './rules';

const NOW = '2026-05-17T13:00:00.000Z';

const field = (over: Partial<ExtractedField> = {}): ExtractedField =>
  ({
    ...buildField({
      key: 'instrument',
      rawValue: 'EURUSD.pro',
      normalizedValue: 'EURUSDPRO',
      confidence: 0.5,
      evidence: [{ source: 'ocr_line', detail: 'read' }],
      extractionMethod: 'ocr_pattern',
      parserVersion: 'metatrader@2026.07.1',
    }),
    ...over,
  }) as ExtractedField;

const rule = (over: Partial<UserRule> = {}): UserRule => ({
  id: 'r1',
  fieldKey: 'instrument',
  platform: 'metatrader5',
  parserFamily: 'metatrader',
  matchRawValue: 'EURUSD.pro',
  correctedRaw: 'EURUSD',
  correctedNormalized: 'EURUSD',
  createdAt: NOW,
  timesApplied: 0,
  timesContradicted: 0,
  active: true,
  ...over,
});

describe('ruleFromCorrection', () => {
  it('creates a rule from a correction on a value that had raw text', () => {
    const r = ruleFromCorrection({
      id: 'r1',
      fieldKey: 'instrument',
      platform: 'metatrader5',
      parserVersion: 'metatrader@2026.07.1',
      originalRaw: 'EURUSD.pro',
      correctedRaw: 'EURUSD',
      correctedNormalized: 'EURUSD',
      now: NOW,
    });
    expect(r).toMatchObject({ parserFamily: 'metatrader', matchRawValue: 'EURUSD.pro', active: true });
  });

  it('refuses to create a rule when there was no raw text to match on', () => {
    // A correction to a previously-missing field is not a repeatable pattern.
    const r = ruleFromCorrection({
      id: 'r1',
      fieldKey: 'stop_price',
      platform: 'metatrader5',
      parserVersion: 'metatrader@2026.07.1',
      originalRaw: null,
      correctedRaw: '1.082',
      correctedNormalized: 1.082,
      now: NOW,
    });
    expect(r).toBeNull();
  });
});

describe('parserFamily', () => {
  it('drops the version so a parser bump keeps working rules', () => {
    expect(parserFamily('metatrader@2026.07.1')).toBe('metatrader');
    expect(parserFamily('metatrader@2027.01.0')).toBe('metatrader');
  });
});

describe('applyRules', () => {
  it('applies a matching rule and marks the field user-confirmed', () => {
    const { field: out, appliedRuleId } = applyRules(field(), 'metatrader5', [rule()]);
    expect(appliedRuleId).toBe('r1');
    expect(out.normalizedValue).toBe('EURUSD');
    expect(out.rawValue).toBe('EURUSD');
    expect(out.verificationState).toBe('user_confirmed');
    expect(out.confidence).toBe(1);
  });

  it('explains itself in the evidence trail', () => {
    const { field: out } = applyRules(field(), 'metatrader5', [rule()]);
    expect(out.evidence[out.evidence.length - 1].detail).toMatch(/correction you made before/i);
  });

  it('matches case- and whitespace-insensitively', () => {
    const { appliedRuleId } = applyRules(field({ rawValue: '  eurusd.PRO  ' }), 'metatrader5', [rule()]);
    expect(appliedRuleId).toBe('r1');
  });

  it('never fuzzy-matches a different raw value', () => {
    const { appliedRuleId } = applyRules(field({ rawValue: 'EURUSD.raw' }), 'metatrader5', [rule()]);
    expect(appliedRuleId).toBeNull();
  });

  it('does not cross platforms', () => {
    expect(applyRules(field(), 'tradingview', [rule()]).appliedRuleId).toBeNull();
  });

  it('does not cross parser families', () => {
    const { appliedRuleId } = applyRules(
      field({ parserVersion: 'tradingview@2026.07.1' }),
      'metatrader5',
      [rule()],
    );
    expect(appliedRuleId).toBeNull();
  });

  it('ignores an inactive rule', () => {
    expect(applyRules(field(), 'metatrader5', [rule({ active: false })]).appliedRuleId).toBeNull();
  });

  it('never overrides a value the user confirmed on this screenshot', () => {
    const confirmed = field({ verificationState: 'user_confirmed', normalizedValue: 'GBPUSD' });
    const { field: out, appliedRuleId } = applyRules(confirmed, 'metatrader5', [rule()]);
    expect(appliedRuleId).toBeNull();
    expect(out.normalizedValue).toBe('GBPUSD');
  });

  it('does nothing for a field with no raw value', () => {
    expect(applyRules(field({ rawValue: null }), 'metatrader5', [rule()]).appliedRuleId).toBeNull();
  });
});

describe('rule lifecycle', () => {
  it('counts applications', () => {
    expect(recordApplication(rule()).timesApplied).toBe(1);
  });

  it('retires a rule after repeated contradictions', () => {
    let r = rule();
    for (let i = 0; i < CONTRADICTION_LIMIT - 1; i++) {
      r = recordContradiction(r);
      expect(r.active).toBe(true);
    }
    r = recordContradiction(r);
    expect(r.active).toBe(false);
  });

  it('replaces a rule with the same match key rather than duplicating it', () => {
    const rules = upsertRule([rule()], rule({ id: 'r2', correctedRaw: 'EURUSD2' }));
    expect(rules).toHaveLength(1);
    expect(rules[0].id).toBe('r2');
  });

  it('keeps rules with different match keys', () => {
    expect(upsertRule([rule()], rule({ id: 'r2', matchRawValue: 'GBPUSD.pro' }))).toHaveLength(2);
  });

  it('deactivates a rule by id so the user can revoke it', () => {
    expect(deactivateRule([rule()], 'r1')[0].active).toBe(false);
  });

  it('builds a stable key', () => {
    expect(ruleKey(rule())).toBe(ruleKey(rule({ matchRawValue: '  EURUSD.PRO ' })));
  });
});

describe('smartDefault', () => {
  const history = (values: string[]) =>
    values.map((normalizedValue) => ({ fieldKey: 'account_currency' as const, platform: 'metatrader5' as const, normalizedValue }));

  it('suggests a clear majority value', () => {
    expect(smartDefault('account_currency', 'metatrader5', history(['USD', 'USD', 'USD', 'EUR']))).toBe('USD');
  });

  it('suggests nothing without enough history', () => {
    expect(smartDefault('account_currency', 'metatrader5', history(['USD', 'USD']))).toBeNull();
  });

  it('suggests nothing when there is only a weak mode', () => {
    expect(smartDefault('account_currency', 'metatrader5', history(['USD', 'USD', 'EUR', 'GBP']))).toBeNull();
  });

  it('does not mix platforms', () => {
    const mixed = [
      ...history(['USD', 'USD', 'USD']),
      { fieldKey: 'account_currency' as const, platform: 'tradingview' as const, normalizedValue: 'EUR' },
    ];
    expect(smartDefault('account_currency', 'tradingview', mixed)).toBeNull();
  });
});
