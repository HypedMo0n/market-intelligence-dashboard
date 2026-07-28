import { buildField, missingField } from '../normalize/fields';
import type { FieldMap } from '../types';
import {
  assessDuplicate,
  fieldOverlap,
  groupDuplicates,
  hammingDistance,
  type DuplicateCandidate,
} from './index';

const V = 'test@1';

function fields(values: Partial<Record<keyof FieldMap, unknown>>): FieldMap {
  const out: FieldMap = {};
  for (const [key, value] of Object.entries(values)) {
    out[key as keyof FieldMap] =
      value === null
        ? missingField(key as never, V, 'not visible')
        : buildField({
            key: key as never,
            rawValue: String(value),
            normalizedValue: value,
            confidence: 0.9,
            evidence: [],
            extractionMethod: 'ocr_pattern',
            parserVersion: V,
          });
  }
  return out;
}

const candidate = (over: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
  id: 'a',
  sha256: 'a'.repeat(64),
  perceptualHash: '0000000000000000',
  capturedAt: '2026-05-17T13:32:00.000Z',
  fields: fields({ instrument: 'EURUSD', entry_value: 1.08451 }),
  ...over,
});

describe('hammingDistance', () => {
  it('is zero for identical hashes', () => {
    expect(hammingDistance('ffffffffffffffff', 'ffffffffffffffff')).toBe(0);
  });

  it('counts differing bits', () => {
    expect(hammingDistance('0000000000000000', '0000000000000001')).toBe(1);
    expect(hammingDistance('0000000000000000', '000000000000000f')).toBe(4);
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
  });

  it('is case insensitive', () => {
    expect(hammingDistance('ABCDEF0123456789', 'abcdef0123456789')).toBe(0);
  });

  it('returns null for missing or malformed hashes', () => {
    expect(hammingDistance(null, 'ffffffffffffffff')).toBeNull();
    expect(hammingDistance('ffff', 'ffffffffffffffff')).toBeNull();
    expect(hammingDistance('zzzz', 'ffff')).toBeNull();
  });
});

describe('fieldOverlap', () => {
  it('is 1 when every comparable field agrees', () => {
    expect(fieldOverlap(fields({ instrument: 'EURUSD', size: 0.1 }), fields({ instrument: 'EURUSD', size: 0.1 }))).toBe(1);
  });

  it('is 0 when comparable fields disagree', () => {
    expect(fieldOverlap(fields({ instrument: 'EURUSD' }), fields({ instrument: 'GBPUSD' }))).toBe(0);
  });

  it('ignores fields that are missing on either side', () => {
    const a = fields({ instrument: 'EURUSD', stop_price: null });
    const b = fields({ instrument: 'EURUSD', stop_price: 1.08 });
    expect(fieldOverlap(a, b)).toBe(1);
  });

  it('is 0 when there is nothing comparable, rather than defaulting to a match', () => {
    expect(fieldOverlap({}, {})).toBe(0);
    expect(fieldOverlap(fields({ instrument: null }), fields({ instrument: null }))).toBe(0);
  });

  it('treats prices equal within floating-point tolerance', () => {
    expect(fieldOverlap(fields({ entry_value: 1.08451 }), fields({ entry_value: 1.08451000000001 }))).toBe(1);
  });
});

describe('assessDuplicate', () => {
  it('reports an exact duplicate when the bytes match', () => {
    const a = candidate();
    const b = candidate({ id: 'b', perceptualHash: 'ffffffffffffffff', fields: fields({ instrument: 'GBPUSD' }) });
    const result = assessDuplicate(a, { ...b, sha256: a.sha256 });
    expect(result.verdict).toBe('exact_duplicate');
    expect(result.confidence).toBe(1);
  });

  it('reports a probable duplicate for a re-saved image', () => {
    const a = candidate();
    const b = candidate({ id: 'b', sha256: 'b'.repeat(64), capturedAt: '2026-05-17T13:32:01.000Z' });
    const result = assessDuplicate(a, b);
    expect(result.verdict).toBe('probable_duplicate');
    expect(result.reasons.join(' ')).toMatch(/look the same/i);
  });

  it('treats visually different images with different data as distinct', () => {
    const a = candidate();
    const b = candidate({
      id: 'b',
      sha256: 'b'.repeat(64),
      perceptualHash: 'ffffffffffffffff',
      fields: fields({ instrument: 'GBPUSD', entry_value: 1.26 }),
      capturedAt: '2026-05-18T09:00:00.000Z',
    });
    expect(assessDuplicate(a, b).verdict).toBe('distinct');
  });

  it('does not call two captures duplicates when the data changed', () => {
    // Same chart seconds apart with a moved price is a real second capture.
    const a = candidate();
    const b = candidate({
      id: 'b',
      sha256: 'b'.repeat(64),
      perceptualHash: '0000000000000003',
      fields: fields({ instrument: 'EURUSD', entry_value: 1.08451, current_price: 1.086 }),
      capturedAt: '2026-05-17T13:32:02.000Z',
    });
    const result = assessDuplicate(a, {
      ...b,
      fields: fields({ instrument: 'EURUSD', entry_value: 1.09 }),
    });
    expect(result.verdict).not.toBe('exact_duplicate');
  });

  it('handles missing perceptual hashes without throwing', () => {
    const a = candidate({ perceptualHash: null });
    const b = candidate({ id: 'b', sha256: 'b'.repeat(64), perceptualHash: null });
    expect(() => assessDuplicate(a, b)).not.toThrow();
  });

  it('handles missing capture times', () => {
    const a = candidate({ capturedAt: null });
    const b = candidate({ id: 'b', sha256: 'b'.repeat(64), capturedAt: null });
    expect(assessDuplicate(a, b).signals.captureTimeDeltaMs).toBeNull();
  });

  it('always explains its reasoning', () => {
    const result = assessDuplicate(candidate(), candidate({ id: 'b', sha256: 'b'.repeat(64) }));
    expect(result.reasons.length).toBeGreaterThan(0);
  });
});

describe('groupDuplicates', () => {
  it('clusters exact and probable duplicates', () => {
    const a = candidate({ id: 'a' });
    const b = candidate({ id: 'b', sha256: 'b'.repeat(64), capturedAt: '2026-05-17T13:32:01.000Z' });
    const c = candidate({
      id: 'c',
      sha256: 'c'.repeat(64),
      perceptualHash: 'ffffffffffffffff',
      fields: fields({ instrument: 'GBPUSD' }),
      capturedAt: '2026-05-18T10:00:00.000Z',
    });

    const groups = groupDuplicates([a, b, c]);
    expect(groups).toHaveLength(1);
    expect(groups[0].memberIds.sort()).toEqual(['a', 'b']);
  });

  it('does not group merely-possible duplicates', () => {
    // A chain of weak similarities must not collapse a whole session.
    const a = candidate({ id: 'a', perceptualHash: '0000000000000000' });
    const b = candidate({
      id: 'b',
      sha256: 'b'.repeat(64),
      perceptualHash: '00000000000000ff',
      fields: fields({ instrument: 'EURUSD', entry_value: 1.09 }),
      capturedAt: '2026-05-17T14:32:00.000Z',
    });
    expect(groupDuplicates([a, b])).toHaveLength(0);
  });

  it('returns no groups for a single item or an empty list', () => {
    expect(groupDuplicates([])).toHaveLength(0);
    expect(groupDuplicates([candidate()])).toHaveLength(0);
  });

  it('never deletes anything — it only reports groups', () => {
    const a = candidate({ id: 'a' });
    const b = candidate({ id: 'b', sha256: 'b'.repeat(64) });
    const groups = groupDuplicates([a, b]);
    // Both members are still listed; nothing is dropped.
    expect(groups[0].memberIds).toHaveLength(2);
  });
});
