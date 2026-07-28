import { buildField, missingField } from '../normalize/fields';
import type { FieldMap } from '../types';
import {
  advance,
  buildBacklog,
  buildBurst,
  BURST_MAX_ITEMS,
  BURST_SECONDS,
  completionMessage,
  initialProgress,
  isBurstFinished,
  makeItem,
  undo,
  type FocusItem,
} from './queue';

const V = 'test@1';

function lowConfidenceFields(): FieldMap {
  return {
    instrument: buildField({
      key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.5,
      evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
    }),
    direction: buildField({
      key: 'direction', rawValue: 'buy', normalizedValue: 'long', confidence: 0.5,
      evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
    }),
    entry_value: buildField({
      key: 'entry_value', rawValue: '1.084', normalizedValue: 1.084, confidence: 0.4,
      evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
      verificationState: 'conflicting',
    }),
    stop_price: missingField('stop_price', V, 'not visible'),
  };
}

describe('buildBacklog', () => {
  const base = {
    screenshots: [{ id: 'shot1', fields: lowConfidenceFields(), state: 'needs_confirmation', autoAppliedKeys: [] }],
    proposedMatches: [],
    duplicateGroups: [],
    failedScreenshotIds: [],
    redactionPendingIds: [],
  };

  it('queues fields that need confirmation', () => {
    const items = buildBacklog(base);
    expect(items.map((i) => i.fieldKey)).toEqual(expect.arrayContaining(['instrument', 'direction', 'entry_value']));
  });

  it('never queues a missing field — missing is a valid resting state', () => {
    expect(buildBacklog(base).map((i) => i.fieldKey)).not.toContain('stop_price');
  });

  it('marks a conflict as a resolve_conflict item', () => {
    const conflict = buildBacklog(base).find((i) => i.fieldKey === 'entry_value')!;
    expect(conflict.kind).toBe('resolve_conflict');
    // A conflict has no single suggestion — the user picks.
    expect(conflict.suggestion).toBeUndefined();
  });

  it('never asks about a field a learned rule already answered', () => {
    const items = buildBacklog({
      ...base,
      screenshots: [{ ...base.screenshots[0], autoAppliedKeys: ['instrument'] }],
    });
    expect(items.map((i) => i.fieldKey)).not.toContain('instrument');
  });

  it('queues proposed matches, duplicates, failures and redactions', () => {
    const items = buildBacklog({
      screenshots: [],
      proposedMatches: [{ id: 'm1', screenshotId: 's1', sessionId: 'sess1', instrument: 'EURUSD', confidence: 0.7 }],
      duplicateGroups: [{ id: 'd1', memberIds: ['a', 'b'] }],
      failedScreenshotIds: ['f1'],
      redactionPendingIds: ['r1'],
    });
    expect(items.map((i) => i.kind).sort()).toEqual([
      'confirm_match', 'retry_failed', 'review_duplicate', 'review_redaction',
    ]);
  });

  it('writes prompts in plain language with no jargon', () => {
    for (const item of buildBacklog(base)) {
      expect(item.prompt).not.toMatch(/verification_state|normalized|parser|confidence/i);
      expect(item.prompt.length).toBeLessThan(80);
    }
  });
});

describe('buildBurst', () => {
  const many = (n: number): FocusItem[] =>
    Array.from({ length: n }, (_, i) =>
      makeItem({
        id: `item${String(i).padStart(3, '0')}`,
        kind: 'confirm_field',
        prompt: 'Confirm?',
        suggestion: { display: 'x', raw: 'x', normalized: 'x' },
        optional: true,
      }),
    );

  it('caps a burst by item count', () => {
    expect(buildBurst(many(40)).items).toHaveLength(BURST_MAX_ITEMS);
  });

  it('caps a burst by estimated seconds', () => {
    const burst = buildBurst(many(40));
    expect(burst.estimatedSeconds).toBeLessThanOrEqual(BURST_SECONDS);
  });

  it('reports how much is left so the burst is visibly finite', () => {
    const burst = buildBurst(many(20));
    expect(burst.remainingAfter).toBe(20 - burst.items.length);
  });

  it('orders cheapest first so momentum builds', () => {
    const cheap = makeItem({ id: 'cheap', kind: 'confirm_field', prompt: '?', suggestion: { display: 'x', raw: 'x', normalized: 'x' }, optional: true });
    const expensive = makeItem({ id: 'expensive', kind: 'resolve_conflict', prompt: '?', optional: false });
    const burst = buildBurst([expensive, cheap]);
    expect(burst.items[0].id).toBe('cheap');
  });

  it('makes a field with no suggestion more expensive than one with', () => {
    const withSuggestion = makeItem({ id: 'a', kind: 'confirm_field', prompt: '?', suggestion: { display: 'x', raw: 'x', normalized: 'x' }, optional: true });
    const withoutSuggestion = makeItem({ id: 'b', kind: 'confirm_field', prompt: '?', optional: true });
    expect(withoutSuggestion.effort).toBeGreaterThan(withSuggestion.effort);
    expect(withoutSuggestion.estimatedSeconds).toBeGreaterThan(withSuggestion.estimatedSeconds);
  });

  it('pushes skipped items to the back without dropping them', () => {
    const items = many(3);
    const burst = buildBurst(items, [items[0].id]);
    expect(burst.items[burst.items.length - 1].id).toBe(items[0].id);
    expect(burst.items).toHaveLength(3);
  });

  it('always returns at least one item even when it exceeds the budget', () => {
    const huge = makeItem({ id: 'huge', kind: 'resolve_conflict', prompt: '?', optional: false });
    expect(buildBurst([huge], [], { seconds: 1 }).items).toHaveLength(1);
  });

  it('returns an empty burst for an empty backlog', () => {
    const burst = buildBurst([]);
    expect(burst.items).toHaveLength(0);
    expect(burst.remainingAfter).toBe(0);
  });

  it('is deterministic for equal-effort items', () => {
    const items = many(10);
    expect(buildBurst(items).items.map((i) => i.id)).toEqual(buildBurst([...items].reverse()).items.map((i) => i.id));
  });
});

describe('progress', () => {
  const burst = buildBurst([
    makeItem({ id: 'a', kind: 'confirm_field', prompt: '?', suggestion: { display: 'x', raw: 'x', normalized: 'x' }, optional: true }),
    makeItem({ id: 'b', kind: 'confirm_field', prompt: '?', suggestion: { display: 'y', raw: 'y', normalized: 'y' }, optional: true }),
  ]);

  it('starts at zero', () => {
    const p = initialProgress(burst);
    expect(p.index).toBe(0);
    expect(p.total).toBe(2);
    expect(isBurstFinished(p)).toBe(false);
  });

  it('advances on completion and on skip', () => {
    let p = initialProgress(burst);
    p = advance(p, 'completed', 'a');
    expect(p.completedIds).toEqual(['a']);
    p = advance(p, 'skipped', 'b');
    expect(p.skippedIds).toEqual(['b']);
    expect(isBurstFinished(p)).toBe(true);
  });

  it('undoes a step so a mis-tap costs nothing', () => {
    let p = initialProgress(burst);
    p = advance(p, 'completed', 'a');
    p = undo(p, 'a');
    expect(p.index).toBe(0);
    expect(p.completedIds).toEqual([]);
  });

  it('never goes below zero on undo', () => {
    expect(undo(initialProgress(burst), 'a').index).toBe(0);
  });
});

describe('completionMessage', () => {
  it('says nothing needs you when there was no work', () => {
    const msg = completionMessage({ index: 0, total: 0, completedIds: [], skippedIds: [] }, 0);
    expect(msg.title).toMatch(/nothing needs you/i);
  });

  it('says all caught up when the backlog is empty', () => {
    const msg = completionMessage({ index: 2, total: 2, completedIds: ['a', 'b'], skippedIds: [] }, 0);
    expect(msg.title).toMatch(/all caught up/i);
  });

  it('reassures rather than pressures when work remains', () => {
    const msg = completionMessage({ index: 2, total: 2, completedIds: ['a', 'b'], skippedIds: [] }, 12);
    expect(msg.body).toMatch(/no rush/i);
  });

  it('never mentions streaks, scores or falling behind', () => {
    const cases = [
      completionMessage({ index: 0, total: 0, completedIds: [], skippedIds: [] }, 0),
      completionMessage({ index: 2, total: 2, completedIds: ['a', 'b'], skippedIds: [] }, 0),
      completionMessage({ index: 1, total: 3, completedIds: ['a'], skippedIds: ['b'] }, 40),
    ];
    for (const msg of cases) {
      const text = `${msg.title} ${msg.body}`.toLowerCase();
      for (const word of ['streak', 'score', 'behind', 'missed', 'failed', 'overdue', 'should', 'keep going']) {
        expect(text).not.toContain(word);
      }
    }
  });

  it('uses singular wording for a single item', () => {
    const msg = completionMessage({ index: 1, total: 1, completedIds: ['a'], skippedIds: [] }, 1);
    expect(msg.body).toMatch(/one more item/i);
  });
});
