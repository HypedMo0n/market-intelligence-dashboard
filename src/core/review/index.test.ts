import {
  buildObservations,
  buildWeeklyReview,
  computeMetrics,
  MIN_WEEKLY_CAPTURES,
  reflectiveQuestion,
  type ReviewInput,
} from './index';

const WEEK_START = '2026-05-11T00:00:00.000Z'; // Monday
const IN_WEEK = '2026-05-13T10:00:00.000Z';
const LAST_WEEK = '2026-05-04T10:00:00.000Z';

function input(over: Partial<ReviewInput> = {}): ReviewInput {
  return {
    sessions: [],
    screenshots: [],
    ruleChanges: [],
    ...over,
  };
}

const session = (over: Partial<ReviewInput['sessions'][number]> = {}) => ({
  id: 's1',
  createdAt: IN_WEEK,
  complete: true,
  reviewedAt: null as string | null,
  planCapturedAt: '2026-05-13T10:00:00.000Z',
  lastCapturedAt: '2026-05-13T11:00:00.000Z',
  screenshotCount: 2,
  finalStateRecorded: true,
  ...over,
});

const screenshot = (over: Partial<ReviewInput['screenshots'][number]> = {}) => ({
  id: 'sh1',
  createdAt: IN_WEEK,
  screenshotType: 'chart_with_open_position' as const,
  missingFieldKeys: [] as never[],
  correctionCount: 0,
  ...over,
});

describe('computeMetrics', () => {
  it('counts complete and incomplete sessions', () => {
    const m = computeMetrics(input({
      sessions: [session({ id: 'a' }), session({ id: 'b', complete: false })],
    }));
    expect(m.completeSessions).toBe(1);
    expect(m.incompleteSessions).toBe(1);
  });

  it('counts capture ordering as a fact about timestamps', () => {
    const m = computeMetrics(input({
      sessions: [
        session({ id: 'a', planCapturedAt: '2026-05-13T10:00:00.000Z', lastCapturedAt: '2026-05-13T11:00:00.000Z' }),
        session({ id: 'b', planCapturedAt: '2026-05-13T12:00:00.000Z', lastCapturedAt: '2026-05-13T12:00:00.000Z' }),
      ],
    }));
    expect(m.sessionsWithPlanBeforeLaterCapture).toBe(1);
    expect(m.sessionsWithPlanAfterLaterCapture).toBe(1);
  });

  it('ignores single-screenshot sessions when counting capture ordering', () => {
    const m = computeMetrics(input({ sessions: [session({ screenshotCount: 1 })] }));
    expect(m.sessionsWithPlanBeforeLaterCapture).toBe(0);
    expect(m.sessionsWithPlanAfterLaterCapture).toBe(0);
  });

  it('finds the most common missing field', () => {
    const m = computeMetrics(input({
      screenshots: [
        screenshot({ id: 'a', missingFieldKeys: ['stop_price', 'target_price'] as never }),
        screenshot({ id: 'b', missingFieldKeys: ['stop_price'] as never }),
      ],
    }));
    expect(m.mostCommonMissingField).toEqual({ key: 'stop_price', label: 'Stop shown', count: 2 });
  });

  it('computes corrections per screenshot', () => {
    const m = computeMetrics(input({
      screenshots: [screenshot({ id: 'a', correctionCount: 2 }), screenshot({ id: 'b', correctionCount: 0 })],
    }));
    expect(m.correctionsPerScreenshot).toBe(1);
  });

  it('measures review consistency across outcomes, not by outcome quality', () => {
    const m = computeMetrics(input({
      sessions: [
        session({ id: 'a', complete: true, reviewedAt: IN_WEEK }),
        session({ id: 'b', complete: false, reviewedAt: IN_WEEK }),
        session({ id: 'c', complete: false, reviewedAt: null }),
      ],
    }));
    expect(m.reviewConsistency).toEqual({ completeReviewed: 1, incompleteReviewed: 1 });
  });

  it('does not divide by zero on empty input', () => {
    const m = computeMetrics(input());
    expect(m.reviewRate).toBe(0);
    expect(m.correctionsPerScreenshot).toBe(0);
    expect(m.mostCommonMissingField).toBeNull();
  });
});

describe('buildObservations', () => {
  const rich = computeMetrics(input({
    sessions: [
      session({ id: 'a', complete: true, reviewedAt: IN_WEEK }),
      session({ id: 'b', complete: false }),
      session({ id: 'c', complete: true, reviewedAt: IN_WEEK }),
      session({ id: 'd', complete: false }),
    ],
    screenshots: [
      screenshot({ id: 'a', missingFieldKeys: ['stop_price'] as never, correctionCount: 1 }),
      screenshot({ id: 'b', missingFieldKeys: ['stop_price'] as never }),
      screenshot({ id: 'c', missingFieldKeys: ['stop_price'] as never }),
      screenshot({ id: 'd' }),
      screenshot({ id: 'e' }),
    ],
    ruleChanges: [{ ruleId: 'r1', changedAt: IN_WEEK }, { ruleId: 'r2', changedAt: IN_WEEK }],
  }));

  it('states the basis for every observation', () => {
    for (const o of buildObservations(rich)) {
      expect(o.basis.length).toBeGreaterThan(0);
      expect(o.text.length).toBeGreaterThan(0);
    }
  });

  it('never mentions profit, loss, or outcome quality', () => {
    const text = buildObservations(rich).map((o) => `${o.text} ${o.basis}`).join(' ').toLowerCase();
    for (const banned of ['profit', 'loss', 'win', 'lose', 'good', 'bad', 'better', 'worse', 'should', 'improve']) {
      expect(text).not.toContain(banned);
    }
  });

  it('never diagnoses or predicts', () => {
    const text = buildObservations(rich).map((o) => o.text).join(' ').toLowerCase();
    for (const banned of ['emotional', 'discipline', 'impulsive', 'overtrading', 'will', 'expect', 'likely']) {
      expect(text).not.toContain(banned);
    }
  });

  it('says nothing when there is not enough data', () => {
    expect(buildObservations(computeMetrics(input()))).toEqual([]);
  });

  it('does not report a missing field seen fewer than three times', () => {
    const metrics = computeMetrics(input({
      screenshots: [screenshot({ id: 'a', missingFieldKeys: ['stop_price'] as never })],
    }));
    expect(buildObservations(metrics).find((o) => o.id === 'missing_field')).toBeUndefined();
  });
});

describe('reflectiveQuestion', () => {
  it('is always an open question', () => {
    const cases = [
      computeMetrics(input()),
      computeMetrics(input({ sessions: [session({ complete: false })] })),
      computeMetrics(input({ screenshots: [screenshot({ missingFieldKeys: ['stop_price'] as never })] })),
    ];
    for (const m of cases) {
      const q = reflectiveQuestion(m);
      expect(q.endsWith('?')).toBe(true);
      expect(q.toLowerCase()).not.toMatch(/you should|try to|make sure/);
    }
  });

  it('is deterministic for the same metrics', () => {
    const m = computeMetrics(input({ sessions: [session({ complete: false })] }));
    expect(reflectiveQuestion(m)).toBe(reflectiveQuestion(m));
  });
});

describe('buildWeeklyReview', () => {
  const reference = new Date('2026-05-15T12:00:00.000Z'); // Friday of the week

  it('only counts activity inside the ISO week', () => {
    const review = buildWeeklyReview(
      input({
        screenshots: [screenshot({ id: 'a' }), screenshot({ id: 'b', createdAt: LAST_WEEK })],
        sessions: [session({ id: 'a' }), session({ id: 'b', createdAt: LAST_WEEK })],
      }),
      reference,
      'UTC',
    );
    expect(review.capturesProcessed).toBe(1);
    expect(review.weekStart).toBe(WEEK_START);
  });

  it('reports exactly one observation, not a wall of statistics', () => {
    const review = buildWeeklyReview(
      input({
        sessions: [session({ id: 'a' }), session({ id: 'b', complete: false }), session({ id: 'c' })],
        screenshots: [screenshot({ id: 'a' }), screenshot({ id: 'b' }), screenshot({ id: 'c' })],
      }),
      reference,
      'UTC',
    );
    expect(review.observation).not.toBeNull();
    expect(Array.isArray(review.observation)).toBe(false);
  });

  it('stays silent when there was too little activity to say anything honest', () => {
    const review = buildWeeklyReview(input({ screenshots: [screenshot()] }), reference, 'UTC');
    expect(review.hasEnoughData).toBe(false);
    expect(review.observation).toBeNull();
    expect(review.capturesProcessed).toBeLessThan(MIN_WEEKLY_CAPTURES);
  });

  it('always includes a reflective question, even with no data', () => {
    expect(buildWeeklyReview(input(), reference, 'UTC').question.endsWith('?')).toBe(true);
  });

  it('never contains a score, rank or streak field', () => {
    const review = buildWeeklyReview(input(), reference, 'UTC');
    const keys = Object.keys(review).join(' ').toLowerCase();
    for (const banned of ['score', 'rank', 'streak', 'profit', 'pnl', 'reward']) {
      expect(keys).not.toContain(banned);
    }
  });

  it('respects the user timezone when choosing the week', () => {
    const tokyo = buildWeeklyReview(input(), new Date('2026-05-11T00:30:00.000Z'), 'Asia/Tokyo');
    // 2026-05-11 09:30 Tokyo is Monday, so the week starts Monday 00:00 Tokyo.
    expect(tokyo.weekStart).toBe('2026-05-10T15:00:00.000Z');
  });
});
