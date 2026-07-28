import {
  attachScheduledContext,
  containsCausalClaim,
  describeFetchFailure,
  FORBIDDEN_CAUSAL_PHRASES,
  isFeatureAvailable,
  type EventSourceConfig,
  type ScheduledEvent,
} from './index';

const verified: EventSourceConfig = { enabled: true, sourceName: 'Example Calendar', verified: true };

const event = (over: Partial<ScheduledEvent> = {}): ScheduledEvent => ({
  id: 'e1',
  scheduledFor: '2026-05-17T13:30:00.000Z',
  title: 'CPI release',
  currency: 'USD',
  sourceName: 'Example Calendar',
  publishedAt: '2026-05-10T00:00:00.000Z',
  ...over,
});

const base = {
  config: verified,
  instrument: 'EURUSD',
  sessionStart: '2026-05-17T13:00:00.000Z',
  sessionEnd: '2026-05-17T14:00:00.000Z',
};

describe('isFeatureAvailable', () => {
  it('requires both enabled and verified', () => {
    expect(isFeatureAvailable(verified)).toBe(true);
    expect(isFeatureAvailable({ ...verified, verified: false })).toBe(false);
    expect(isFeatureAvailable({ ...verified, enabled: false })).toBe(false);
    expect(isFeatureAvailable(null)).toBe(false);
    expect(isFeatureAvailable(undefined)).toBe(false);
  });
});

describe('attachScheduledContext', () => {
  it('attaches an event that occurred during the session', () => {
    const result = attachScheduledContext({ ...base, events: [event()] });
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('CPI release');
  });

  it('uses co-occurrence wording, never causation', () => {
    const [attached] = attachScheduledContext({ ...base, events: [event()] });
    expect(attached.statement).toBe('This scheduled event occurred during the recorded session.');
    expect(containsCausalClaim(attached.statement)).toBeNull();
  });

  it('preserves the source and publication time so the user can check it', () => {
    const [attached] = attachScheduledContext({ ...base, events: [event()] });
    expect(attached.sourceName).toBe('Example Calendar');
    expect(attached.publishedAt).toBe('2026-05-10T00:00:00.000Z');
  });

  it('returns nothing rather than fake data when no source is configured', () => {
    expect(attachScheduledContext({ ...base, config: null, events: [event()] })).toEqual([]);
  });

  it('returns nothing when the source is unverified', () => {
    expect(
      attachScheduledContext({ ...base, config: { ...verified, verified: false }, events: [event()] }),
    ).toEqual([]);
  });

  it('matches events by the instrument currencies', () => {
    const events = [event({ id: 'usd', currency: 'USD' }), event({ id: 'jpy', currency: 'JPY' })];
    expect(attachScheduledContext({ ...base, events }).map((e) => e.id)).toEqual(['usd']);
  });

  it('includes both sides of an FX pair', () => {
    const events = [event({ id: 'usd', currency: 'USD' }), event({ id: 'eur', currency: 'EUR' })];
    expect(attachScheduledContext({ ...base, events }).map((e) => e.id).sort()).toEqual(['eur', 'usd']);
  });

  it('maps metals to USD', () => {
    const result = attachScheduledContext({ ...base, instrument: 'XAUUSD', events: [event({ currency: 'USD' })] });
    expect(result).toHaveLength(1);
  });

  it('includes events just outside the session inside the window', () => {
    const result = attachScheduledContext({
      ...base,
      events: [event({ scheduledFor: '2026-05-17T12:00:00.000Z' })],
    });
    expect(result).toHaveLength(1);
    expect(result[0].offsetMs).toBeLessThan(0);
  });

  it('excludes events well outside the window', () => {
    expect(
      attachScheduledContext({ ...base, events: [event({ scheduledFor: '2026-05-17T20:00:00.000Z' })] }),
    ).toEqual([]);
  });

  it('reports a zero offset for an event inside the session', () => {
    expect(attachScheduledContext({ ...base, events: [event()] })[0].offsetMs).toBe(0);
  });

  it('returns nothing when the instrument or session window is unknown', () => {
    expect(attachScheduledContext({ ...base, instrument: null, events: [event()] })).toEqual([]);
    expect(attachScheduledContext({ ...base, sessionStart: null, events: [event()] })).toEqual([]);
  });

  it('returns nothing for an instrument with no currency mapping', () => {
    expect(attachScheduledContext({ ...base, instrument: 'WEIRDTHING', events: [event()] })).toEqual([]);
  });

  it('ignores malformed timestamps rather than throwing', () => {
    expect(() =>
      attachScheduledContext({ ...base, events: [event({ scheduledFor: 'not a date' })] }),
    ).not.toThrow();
    expect(attachScheduledContext({ ...base, events: [event({ scheduledFor: 'not a date' })] })).toEqual([]);
  });

  it('sorts by scheduled time', () => {
    const events = [
      event({ id: 'late', scheduledFor: '2026-05-17T13:50:00.000Z' }),
      event({ id: 'early', scheduledFor: '2026-05-17T13:10:00.000Z' }),
    ];
    expect(attachScheduledContext({ ...base, events }).map((e) => e.id)).toEqual(['early', 'late']);
  });
});

describe('containsCausalClaim', () => {
  it.each(FORBIDDEN_CAUSAL_PHRASES)('flags "%s"', (phrase) => {
    expect(containsCausalClaim(`The move ${phrase} something.`)).toBe(phrase);
  });

  it('allows the approved co-occurrence wording', () => {
    expect(containsCausalClaim('This scheduled event occurred during the recorded session.')).toBeNull();
  });
});

describe('describeFetchFailure', () => {
  it('always explains what happened and the safest next action', () => {
    for (const kind of ['not_configured', 'unverified', 'network', 'unavailable'] as const) {
      const failure = describeFetchFailure(kind);
      expect(failure.message.length).toBeGreaterThan(0);
      expect(failure.nextAction.length).toBeGreaterThan(0);
    }
  });

  it('reassures that the journal is unaffected on a network failure', () => {
    expect(describeFetchFailure('network').nextAction).toMatch(/session is saved/i);
  });

  it('never says only "try again later"', () => {
    for (const kind of ['not_configured', 'unverified', 'network', 'unavailable'] as const) {
      expect(describeFetchFailure(kind).nextAction.toLowerCase()).not.toBe('try again later.');
    }
  });
});
