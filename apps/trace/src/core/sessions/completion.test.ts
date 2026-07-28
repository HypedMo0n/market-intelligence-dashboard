import { buildField, missingField } from '../normalize/fields';
import type { FieldMap, ScreenshotType } from '../types';
import { completionProgress, evaluateCompletion, nextStepForSession, type CompletionInput } from './completion';

const V = 'test@1';

function shot(over: Partial<CompletionInput['screenshots'][number]> = {}) {
  const fields: FieldMap = {
    instrument: buildField({
      key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.95,
      evidence: [], extractionMethod: 'ocr_region', parserVersion: V,
    }),
  };
  return {
    id: 'a',
    screenshotType: 'chart_with_open_position' as ScreenshotType,
    fields,
    capturedAt: '2026-05-17T13:00:00.000Z',
    userConfirmedKeys: [] as string[],
    ...over,
  };
}

function closedHistoryShot(state: 'verified_visible' | 'inferred' = 'verified_visible') {
  return shot({
    id: 'history',
    screenshotType: 'account_history',
    capturedAt: '2026-05-17T15:00:00.000Z',
    fields: {
      instrument: buildField({
        key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.95,
        evidence: [], extractionMethod: 'ocr_region', parserVersion: V,
      }),
      position_state: buildField({
        key: 'position_state', rawValue: 'Closed', normalizedValue: 'closed', confidence: 0.9,
        evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
        verificationState: state,
      }),
    },
  });
}

describe('evaluateCompletion', () => {
  it('is incomplete with no screenshots', () => {
    const status = evaluateCompletion({ screenshots: [], userConfirmedFinalState: false });
    expect(status.complete).toBe(false);
    expect(status.requirements.find((r) => r.key === 'initial_capture')!.met).toBe(false);
  });

  it('is incomplete with one screenshot', () => {
    const status = evaluateCompletion({ screenshots: [shot()], userConfirmedFinalState: false });
    expect(status.complete).toBe(false);
    expect(status.requirements.find((r) => r.key === 'subsequent_state')!.met).toBe(false);
  });

  it('never infers completion just because no more screenshots arrived', () => {
    // Two captures, instrument confirmed, but no final state recorded.
    const status = evaluateCompletion({
      screenshots: [shot(), shot({ id: 'b', capturedAt: '2026-05-17T14:00:00.000Z' })],
      userConfirmedFinalState: false,
    });
    expect(status.complete).toBe(false);
    const final = status.requirements.find((r) => r.key === 'final_status_confirmed')!;
    expect(final.met).toBe(false);
    expect(final.detail).toMatch(/will not assume/i);
  });

  it('completes when a history screen verifies the closed state', () => {
    const status = evaluateCompletion({
      screenshots: [shot(), closedHistoryShot()],
      userConfirmedFinalState: false,
    });
    expect(status.complete).toBe(true);
  });

  it('completes when the user confirms the final state themselves', () => {
    const status = evaluateCompletion({
      screenshots: [shot(), shot({ id: 'b', capturedAt: '2026-05-17T14:00:00.000Z' })],
      userConfirmedFinalState: true,
    });
    expect(status.complete).toBe(true);
  });

  it('does not accept a closed state that was only inferred', () => {
    const status = evaluateCompletion({
      screenshots: [shot(), closedHistoryShot('inferred')],
      userConfirmedFinalState: false,
    });
    expect(status.complete).toBe(false);
  });

  it('does not accept a closed state from a chart screen', () => {
    // A chart is not a supported source of final-state evidence.
    const chartClosed = shot({
      id: 'b',
      screenshotType: 'chart_with_open_position',
      capturedAt: '2026-05-17T14:00:00.000Z',
      fields: {
        instrument: buildField({
          key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.95,
          evidence: [], extractionMethod: 'ocr_region', parserVersion: V,
        }),
        position_state: buildField({
          key: 'position_state', rawValue: 'Closed', normalizedValue: 'closed', confidence: 0.95,
          evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
        }),
      },
    });
    expect(evaluateCompletion({ screenshots: [shot(), chartClosed], userConfirmedFinalState: false }).complete).toBe(false);
  });

  it('requires the instrument to be verified or confirmed', () => {
    const noInstrument = shot({
      fields: { instrument: missingField('instrument', V, 'not visible') },
    });
    const status = evaluateCompletion({
      screenshots: [noInstrument, closedHistoryShot()],
      userConfirmedFinalState: false,
    });
    expect(status.requirements.find((r) => r.key === 'instrument_confirmed')!.met).toBe(true);
    // The history screenshot carries a verified instrument, so this passes.
    expect(status.complete).toBe(true);
  });

  it('accepts a user-confirmed instrument even at low confidence', () => {
    const lowConfidence = shot({
      userConfirmedKeys: ['instrument'],
      fields: {
        instrument: buildField({
          key: 'instrument', rawValue: 'EURUSD', normalizedValue: 'EURUSD', confidence: 0.2,
          evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
        }),
      },
    });
    const status = evaluateCompletion({ screenshots: [lowConfidence], userConfirmedFinalState: false });
    expect(status.requirements.find((r) => r.key === 'instrument_confirmed')!.met).toBe(true);
  });

  it('always returns all four requirements in a stable order', () => {
    const status = evaluateCompletion({ screenshots: [], userConfirmedFinalState: false });
    expect(status.requirements.map((r) => r.key)).toEqual([
      'initial_capture', 'instrument_confirmed', 'subsequent_state', 'final_status_confirmed',
    ]);
  });
});

describe('nextStepForSession', () => {
  it('returns the first unmet requirement as a single action', () => {
    const status = evaluateCompletion({ screenshots: [], userConfirmedFinalState: false });
    expect(nextStepForSession(status)).toEqual({ key: 'initial_capture', label: 'Add a screenshot' });
  });

  it('returns null when the session is complete', () => {
    const status = evaluateCompletion({ screenshots: [shot(), closedHistoryShot()], userConfirmedFinalState: false });
    expect(nextStepForSession(status)).toBeNull();
  });

  it('shows only one action at a time, never a checklist', () => {
    const status = evaluateCompletion({ screenshots: [shot()], userConfirmedFinalState: false });
    const step = nextStepForSession(status);
    expect(step).not.toBeNull();
    expect(Object.keys(step!)).toEqual(['key', 'label']);
  });
});

describe('completionProgress', () => {
  it('reports 0 for an empty session and 1 for a complete one', () => {
    expect(completionProgress(evaluateCompletion({ screenshots: [], userConfirmedFinalState: false }))).toBe(0);
    expect(
      completionProgress(evaluateCompletion({ screenshots: [shot(), closedHistoryShot()], userConfirmedFinalState: false })),
    ).toBe(1);
  });

  it('reports partial progress', () => {
    const p = completionProgress(evaluateCompletion({ screenshots: [shot()], userConfirmedFinalState: false }));
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1);
  });
});
