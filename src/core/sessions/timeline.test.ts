import { buildField, missingField } from '../normalize/fields';
import type { FieldMap, SessionEvent } from '../types';
import {
  buildTimeline,
  diffScreenshots,
  displayValue,
  FIELD_LABELS,
  type BuildTimelineInput,
  type TimelineScreenshot,
} from './timeline';

const V = 'test@1';

function fields(values: Record<string, unknown>): FieldMap {
  const out: FieldMap = {};
  for (const [key, value] of Object.entries(values)) {
    out[key as keyof FieldMap] =
      value === null
        ? missingField(key as never, V, 'not visible')
        : buildField({
            key: key as never, rawValue: String(value), normalizedValue: value, confidence: 0.9,
            evidence: [], extractionMethod: 'ocr_pattern', parserVersion: V,
          });
  }
  return out;
}

const shot = (over: Partial<TimelineScreenshot> = {}): TimelineScreenshot => ({
  id: 'a',
  screenshotType: 'chart_with_open_position',
  capturedAt: '2026-05-17T13:00:00.000Z',
  addedAt: '2026-05-17T13:00:05.000Z',
  originalFields: fields({ instrument: 'EURUSD', entry_value: 1.08451, current_price: 1.08477 }),
  corrections: [],
  ...over,
});

const emptyInput: BuildTimelineInput = {
  screenshots: [],
  voiceNotes: [],
  events: [],
  scheduledContext: [],
  reviews: [],
};

describe('displayValue', () => {
  it('says "Not visible" rather than showing a blank', () => {
    expect(displayValue(undefined)).toBe('Not visible');
    expect(displayValue(missingField('stop_price', V, 'x'))).toBe('Not visible');
  });

  it('never renders a missing value as zero', () => {
    expect(displayValue(missingField('entry_value', V, 'x'))).not.toBe('0');
  });

  it('renders numbers, strings and money', () => {
    expect(displayValue(fields({ entry_value: 1.08451 }).entry_value)).toBe('1.08451');
    expect(displayValue(fields({ instrument: 'EURUSD' }).instrument)).toBe('EURUSD');
    expect(displayValue(fields({ displayed_pl: { amount: -12.4, currency: 'USD' } }).displayed_pl)).toBe('-12.4 USD');
  });

  it('omits a currency that was not displayed', () => {
    expect(displayValue(fields({ displayed_pl: { amount: -12.4, currency: null } }).displayed_pl)).toBe('-12.4');
  });
});

describe('diffScreenshots', () => {
  it('reports fields whose values changed', () => {
    const before = shot({ id: 'a' });
    const after = shot({
      id: 'b',
      originalFields: fields({ instrument: 'EURUSD', entry_value: 1.08451, current_price: 1.086 }),
    });
    const changes = diffScreenshots(before, after);
    expect(changes).toEqual([
      { key: 'current_price', label: FIELD_LABELS.current_price, before: '1.08477', after: '1.086' },
    ]);
  });

  it('does not treat an appearing field as a change', () => {
    const before = shot({ id: 'a', originalFields: fields({ instrument: 'EURUSD', stop_price: null }) });
    const after = shot({ id: 'b', originalFields: fields({ instrument: 'EURUSD', stop_price: 1.082 }) });
    expect(diffScreenshots(before, after)).toBeUndefined();
  });

  it('returns undefined when nothing changed', () => {
    expect(diffScreenshots(shot({ id: 'a' }), shot({ id: 'b' }))).toBeUndefined();
  });
});

describe('buildTimeline', () => {
  it('returns an empty timeline for an empty session', () => {
    expect(buildTimeline(emptyInput)).toEqual([]);
  });

  it('renders a screenshot followed by its extraction', () => {
    const entries = buildTimeline({ ...emptyInput, screenshots: [shot()] });
    expect(entries.map((e) => e.kind)).toEqual(['screenshot', 'extraction']);
    expect(entries[0].title).toBe('First screenshot');
  });

  it('orders by time', () => {
    const entries = buildTimeline({
      ...emptyInput,
      screenshots: [
        shot({ id: 'b', capturedAt: '2026-05-17T14:00:00.000Z' }),
        shot({ id: 'a', capturedAt: '2026-05-17T13:00:00.000Z' }),
      ],
    });
    expect(entries[0].screenshotId).toBe('a');
  });

  it('keeps the original extraction AND the correction, never replacing one with the other', () => {
    const entries = buildTimeline({
      ...emptyInput,
      screenshots: [
        shot({
          corrections: [{
            id: 'c1',
            fieldKey: 'entry_value',
            previousRaw: '1.08451',
            correctedRaw: '1.08450',
            correctedNormalized: 1.0845,
            correctedAt: '2026-05-17T13:05:00.000Z',
          }],
        }),
      ],
    });

    const extraction = entries.find((e) => e.kind === 'extraction')!;
    const correction = entries.find((e) => e.kind === 'correction')!;

    // The original reading is still 1.08451 in the extraction entry.
    expect(extraction.fields!.find((f) => f.key === 'entry_value')!.display).toBe('1.08451');
    // And the correction shows both sides.
    expect(correction.changes![0]).toEqual({
      key: 'entry_value', label: 'Entry', before: '1.08451', after: '1.08450',
    });
    // The correction comes after the extraction.
    expect(entries.indexOf(correction)).toBeGreaterThan(entries.indexOf(extraction));
  });

  it('describes a correction on a previously-missing field honestly', () => {
    const entries = buildTimeline({
      ...emptyInput,
      screenshots: [
        shot({
          corrections: [{
            id: 'c1', fieldKey: 'stop_price', previousRaw: null, correctedRaw: '1.082',
            correctedNormalized: 1.082, correctedAt: '2026-05-17T13:05:00.000Z',
          }],
        }),
      ],
    });
    expect(entries.find((e) => e.kind === 'correction')!.changes![0].before).toBe('Not visible');
  });

  it('adds a change entry between consecutive screenshots', () => {
    const entries = buildTimeline({
      ...emptyInput,
      screenshots: [
        shot({ id: 'a' }),
        shot({
          id: 'b',
          capturedAt: '2026-05-17T14:00:00.000Z',
          originalFields: fields({ instrument: 'EURUSD', entry_value: 1.08451, current_price: 1.086 }),
        }),
      ],
    });
    const change = entries.find((e) => e.kind === 'change');
    expect(change).toBeDefined();
    expect(change!.changes![0].key).toBe('current_price');
  });

  it('separates a draft voice transcript from a confirmed one', () => {
    const draft = buildTimeline({
      ...emptyInput,
      voiceNotes: [{
        id: 'v1', screenshotId: 'a', recordedAt: '2026-05-17T13:01:00.000Z', durationMs: 8000,
        transcript: 'Waiting for the retest', transcriptConfirmed: false,
        draftTags: ['retest'], confirmedTags: [],
      }],
    });
    const entry = draft.find((e) => e.kind === 'voice_note')!;
    expect(entry.title).toMatch(/draft transcript/i);
    expect(entry.meta!.draftTags).toEqual(['retest']);
    expect(entry.meta!.confirmedTags).toEqual([]);
  });

  it('drops draft tags once the user has confirmed tags', () => {
    const entries = buildTimeline({
      ...emptyInput,
      voiceNotes: [{
        id: 'v1', screenshotId: 'a', recordedAt: '2026-05-17T13:01:00.000Z', durationMs: 8000,
        transcript: 'Waiting for the retest', transcriptConfirmed: true,
        draftTags: ['retest', 'guessed'], confirmedTags: ['retest'],
      }],
    });
    const entry = entries.find((e) => e.kind === 'voice_note')!;
    expect(entry.meta!.draftTags).toEqual([]);
    expect(entry.meta!.confirmedTags).toEqual(['retest']);
  });

  it('handles an audio-only note with no transcript', () => {
    const entries = buildTimeline({
      ...emptyInput,
      voiceNotes: [{
        id: 'v1', screenshotId: null, recordedAt: '2026-05-17T13:01:00.000Z', durationMs: 5000,
        transcript: null, transcriptConfirmed: false, draftTags: [], confirmedTags: [],
      }],
    });
    expect(entries.find((e) => e.kind === 'voice_note')!.body).toMatch(/audio only/i);
  });

  it('states scheduled-event context as co-occurrence, never causation', () => {
    const entries = buildTimeline({
      ...emptyInput,
      scheduledContext: [{
        id: 'e1', occurredAt: '2026-05-17T13:30:00.000Z', title: 'CPI release',
        currency: 'USD', sourceName: 'Example Calendar', publishedAt: '2026-05-10T00:00:00.000Z',
      }],
    });
    const body = entries.find((e) => e.kind === 'scheduled_context')!.body!;
    expect(body).toMatch(/was scheduled during the time covered by this session/i);
    for (const banned of ['caused', 'because', 'due to', 'led to', 'will move']) {
      expect(body.toLowerCase()).not.toContain(banned);
    }
    expect(body).toMatch(/Source: Example Calendar/);
  });

  it('includes the final state and review entries', () => {
    const event: SessionEvent = {
      id: 'ev1', sessionId: 's1', type: 'session_completed',
      occurredAt: '2026-05-17T16:00:00.000Z',
      payload: { detail: 'Closed, confirmed from the History screen.' }, actor: 'user',
    };
    const entries = buildTimeline({
      ...emptyInput,
      events: [event],
      reviews: [{ id: 'r1', reviewedAt: '2026-05-18T09:00:00.000Z', note: 'Waited for the retest.' }],
    });
    expect(entries.map((e) => e.kind)).toEqual(['final_state', 'review']);
  });

  it('produces stable ids so entries can be keyed in a list', () => {
    const entries = buildTimeline({ ...emptyInput, screenshots: [shot()] });
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    expect(entries[0].id).toBe('shot:a');
  });

  it('labels every field state so nothing is silently presented as fact', () => {
    const entries = buildTimeline({
      ...emptyInput,
      screenshots: [shot({ originalFields: fields({ instrument: 'EURUSD', stop_price: null }) })],
    });
    const rows = entries.find((e) => e.kind === 'extraction')!.fields!;
    expect(rows.find((r) => r.key === 'stop_price')!.state).toBe('missing');
    expect(rows.find((r) => r.key === 'stop_price')!.display).toBe('Not visible');
  });
});
