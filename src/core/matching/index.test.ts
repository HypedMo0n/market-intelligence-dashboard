import { buildField, missingField } from '../normalize/fields';
import type { FieldMap, Platform } from '../types';
import {
  assessMatch,
  AUTO_GROUP_THRESHOLD,
  proposeMatch,
  summariseSession,
  type MatchCandidate,
  type SessionSummary,
} from './index';

const V = 'test@1';

function fields(values: Record<string, unknown>, confirmed: string[] = []): FieldMap {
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
            extractionMethod: confirmed.includes(key) ? 'user_input' : 'ocr_pattern',
            parserVersion: V,
          });
  }
  return out;
}

const shot = (over: Partial<MatchCandidate> = {}): MatchCandidate => ({
  id: 's1',
  platform: 'metatrader5' as Platform,
  fields: fields({ instrument: 'EURUSD', entry_value: 1.08451, direction: 'long', size: 0.1 }),
  capturedAt: '2026-05-17T13:32:00.000Z',
  perceptualHash: '0000000000000000',
  userConfirmedKeys: [],
  ...over,
});

const session = (over: Partial<SessionSummary> = {}): SessionSummary => {
  const screenshots = over.screenshots ?? [shot({ id: 'base' })];
  return {
    id: 'sess1',
    instrument: 'EURUSD',
    platform: 'metatrader5',
    firstCapturedAt: '2026-05-17T13:30:00.000Z',
    lastCapturedAt: '2026-05-17T13:35:00.000Z',
    screenshots,
    rejectedScreenshotIds: [],
    ...over,
  };
};

describe('hard vetoes', () => {
  it('never rematches a screenshot the user rejected', () => {
    const result = assessMatch(shot({ id: 'x' }), session({ rejectedScreenshotIds: ['x'] }));
    expect(result.decision).toBe('no_match');
    expect(result.confidence).toBe(0);
    expect(result.reasonsAgainst[0].code).toBe('user_rejected');
  });

  it('rejects a different instrument outright', () => {
    const result = assessMatch(shot({ fields: fields({ instrument: 'GBPUSD' }) }), session());
    expect(result.decision).toBe('no_match');
    expect(result.reasonsAgainst[0].code).toBe('instrument_mismatch');
  });

  it('rejects an incompatible platform', () => {
    const result = assessMatch(shot({ platform: 'tradingview' }), session({ platform: 'metatrader5' }));
    expect(result.decision).toBe('no_match');
    expect(result.reasonsAgainst[0].code).toBe('platform_mismatch');
  });

  it('accepts MT4 and MT5 as the same platform family', () => {
    const result = assessMatch(shot({ platform: 'metatrader4' }), session({ platform: 'metatrader5' }));
    expect(result.decision).not.toBe('no_match');
  });

  it('treats a generic capture as platform-compatible', () => {
    const result = assessMatch(shot({ platform: 'generic' }), session({ platform: 'metatrader5' }));
    expect(result.decision).not.toBe('no_match');
  });

  it('rejects a capture more than three days from the session', () => {
    const result = assessMatch(shot({ capturedAt: '2026-05-25T13:32:00.000Z' }), session());
    expect(result.decision).toBe('no_match');
    expect(result.reasonsAgainst[0].code).toBe('outside_max_window');
  });
});

describe('positive matching', () => {
  it('auto-groups a strong match', () => {
    const result = assessMatch(shot({ id: 'new' }), session());
    expect(result.confidence).toBeGreaterThanOrEqual(AUTO_GROUP_THRESHOLD);
    expect(result.decision).toBe('auto_group');
    expect(result.reasonsFor.map((r) => r.code)).toEqual(
      expect.arrayContaining(['same_instrument', 'close_in_time', 'same_entry']),
    );
  });

  it('weights a user-confirmed instrument more heavily', () => {
    const plain = assessMatch(shot({ id: 'a' }), session());
    const confirmed = assessMatch(shot({ id: 'b', userConfirmedKeys: ['instrument'] }), session());
    expect(confirmed.confidence).toBeGreaterThanOrEqual(plain.confidence);
    expect(confirmed.reasonsFor.find((r) => r.code === 'same_instrument')!.detail).toMatch(/you confirmed/i);
  });

  it('supports an open → closed progression', () => {
    const base = shot({ id: 'base', fields: fields({ instrument: 'EURUSD', position_state: 'open', entry_value: 1.08451 }) });
    const closing = shot({
      id: 'close',
      fields: fields({ instrument: 'EURUSD', position_state: 'closed', entry_value: 1.08451 }),
      capturedAt: '2026-05-17T13:40:00.000Z',
    });
    const result = assessMatch(closing, session({ screenshots: [base] }));
    expect(result.reasonsFor.map((r) => r.code)).toContain('state_progression');
  });
});

describe('conservative behaviour — a false merge is worse than no merge', () => {
  it('does not auto-group when the visible entry differs', () => {
    const result = assessMatch(
      shot({ fields: fields({ instrument: 'EURUSD', entry_value: 1.09999, direction: 'long' }) }),
      session(),
    );
    expect(result.decision).not.toBe('auto_group');
    expect(result.reasonsAgainst.map((r) => r.code)).toContain('different_entry');
  });

  it('does not auto-group when the direction is opposite', () => {
    const result = assessMatch(
      shot({ fields: fields({ instrument: 'EURUSD', entry_value: 1.08451, direction: 'short' }) }),
      session(),
    );
    expect(result.decision).not.toBe('auto_group');
    expect(result.reasonsAgainst.map((r) => r.code)).toContain('different_direction');
  });

  it('still groups when only the stop moved, which is normal within a session', () => {
    // Instrument, entry and direction all agree; the user moved their stop.
    // Refusing to group here would create busywork without preventing a merge
    // error, because the entry price already identifies the position.
    const base = shot({
      id: 'base',
      fields: fields({ instrument: 'EURUSD', entry_value: 1.08451, direction: 'long', stop_price: 1.082 }),
    });
    const result = assessMatch(
      shot({
        id: 'new',
        fields: fields({ instrument: 'EURUSD', entry_value: 1.08451, direction: 'long', stop_price: 1.07 }),
        userConfirmedKeys: ['instrument'],
      }),
      session({ screenshots: [base] }),
    );
    expect(result.decision).toBe('auto_group');
    // The disagreement is still recorded and shown to the user.
    expect(result.reasonsAgainst.map((r) => r.code)).toContain('different_stop_price');
  });

  it('a strong objection blocks auto-grouping even when the score is high', () => {
    // A weight >= 0.3 objection is a veto regardless of accumulated score.
    const base = shot({
      id: 'base',
      fields: fields({ instrument: 'EURUSD', entry_value: 1.08451, direction: 'long', size: 0.1 }),
    });
    const result = assessMatch(
      shot({
        id: 'new',
        fields: fields({ instrument: 'EURUSD', entry_value: 1.09999, direction: 'long', size: 0.1 }),
        userConfirmedKeys: ['instrument'],
      }),
      session({ screenshots: [base] }),
    );
    expect(result.reasonsAgainst.some((r) => r.weight >= 0.3)).toBe(true);
    expect(result.decision).not.toBe('auto_group');
  });

  it('does not auto-group a screenshot with no readable instrument', () => {
    const result = assessMatch(shot({ fields: fields({ instrument: null, entry_value: 1.08451 }) }), session());
    expect(result.decision).not.toBe('auto_group');
    expect(result.reasonsAgainst.map((r) => r.code)).toContain('instrument_unknown');
  });

  it('penalises a missing capture time', () => {
    const result = assessMatch(shot({ capturedAt: null }), session());
    expect(result.reasonsAgainst.map((r) => r.code)).toContain('no_capture_time');
  });

  it('ignores a conflicting field as evidence', () => {
    const conflicted = fields({ instrument: 'EURUSD', entry_value: 1.08451 });
    conflicted.entry_value!.verificationState = 'conflicting';
    const result = assessMatch(shot({ fields: conflicted }), session());
    expect(result.reasonsFor.map((r) => r.code)).not.toContain('same_entry');
  });

  it('always reports reasons both for and against', () => {
    const result = assessMatch(shot({ capturedAt: null }), session());
    expect(result.reasonsFor.length).toBeGreaterThan(0);
    expect(result.reasonsAgainst.length).toBeGreaterThan(0);
  });
});

describe('proposeMatch', () => {
  it('returns null when nothing matches', () => {
    expect(proposeMatch(shot({ fields: fields({ instrument: 'AUDCAD' }) }), [session()])).toBeNull();
  });

  it('picks the best session', () => {
    const other = session({ id: 'sess2', instrument: 'EURUSD', screenshots: [shot({ id: 'o', fields: fields({ instrument: 'EURUSD', entry_value: 1.2 }) })] });
    const proposal = proposeMatch(shot({ id: 'new' }), [other, session()]);
    expect(proposal!.sessionId).toBe('sess1');
  });

  it('downgrades to needs_confirmation when two sessions score almost equally', () => {
    const s1 = session({ id: 'sess1' });
    const s2 = session({ id: 'sess2' });
    const proposal = proposeMatch(shot({ id: 'new' }), [s1, s2]);
    expect(proposal!.assessment.decision).toBe('needs_confirmation');
    expect(proposal!.assessment.reasonsAgainst.map((r) => r.code)).toContain('ambiguous_between_sessions');
  });

  it('handles an empty session list', () => {
    expect(proposeMatch(shot(), [])).toBeNull();
  });
});

describe('summariseSession', () => {
  it('prefers a user-confirmed instrument over the majority reading', () => {
    const a = shot({ id: 'a', fields: fields({ instrument: 'EURUSD' }) });
    const b = shot({ id: 'b', fields: fields({ instrument: 'EURUSD' }) });
    const c = shot({ id: 'c', fields: fields({ instrument: 'GBPUSD' }), userConfirmedKeys: ['instrument'] });
    expect(summariseSession('s', [a, b, c]).instrument).toBe('GBPUSD');
  });

  it('falls back to the most common extracted instrument', () => {
    const a = shot({ id: 'a', fields: fields({ instrument: 'EURUSD' }) });
    const b = shot({ id: 'b', fields: fields({ instrument: 'EURUSD' }) });
    const c = shot({ id: 'c', fields: fields({ instrument: 'GBPUSD' }) });
    expect(summariseSession('s', [a, b, c]).instrument).toBe('EURUSD');
  });

  it('computes the capture window', () => {
    const summary = summariseSession('s', [
      shot({ id: 'a', capturedAt: '2026-05-17T13:35:00.000Z' }),
      shot({ id: 'b', capturedAt: '2026-05-17T13:30:00.000Z' }),
    ]);
    expect(summary.firstCapturedAt).toBe('2026-05-17T13:30:00.000Z');
    expect(summary.lastCapturedAt).toBe('2026-05-17T13:35:00.000Z');
  });

  it('prefers a specific platform over a generic one', () => {
    const summary = summariseSession('s', [
      shot({ id: 'a', platform: 'generic' }),
      shot({ id: 'b', platform: 'tradingview' }),
    ]);
    expect(summary.platform).toBe('tradingview');
  });

  it('handles an empty session', () => {
    const summary = summariseSession('s', []);
    expect(summary.instrument).toBeNull();
    expect(summary.firstCapturedAt).toBeNull();
    expect(summary.platform).toBe('unknown');
  });
});
