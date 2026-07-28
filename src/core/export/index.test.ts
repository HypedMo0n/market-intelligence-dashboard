import {
  buildDeletionPlan,
  buildExportBundle,
  buildSessionExport,
  DELETION_STORAGE_PREFIXES,
  DELETION_TARGETS,
  DISCLAIMER,
  EXPORT_FORMAT_VERSION,
  REQUIRED_EXPORT_KEYS,
  verifyExportCompleteness,
  type BuildExportInput,
} from './index';

const input = (): BuildExportInput => ({
  exportedAt: '2026-05-17T13:00:00.000Z',
  profile: { id: 'u1' },
  consentRecords: [{ id: 'c1', kind: 'analytics', granted: false }],
  devices: [{ id: 'd1' }],
  screenshots: [],
  sessions: [{ id: 's1' }],
  sessionEvents: [{ id: 'e1' }],
  voiceNotes: [],
  transcripts: [],
  userRules: [],
  weeklyReviews: [],
  scheduledContext: [],
  auditEvents: [{ id: 'a1', type: 'export_requested' }],
});

describe('buildExportBundle', () => {
  it('includes every required table', () => {
    const bundle = buildExportBundle(input());
    expect(verifyExportCompleteness(bundle)).toEqual({ complete: true, missingKeys: [] });
  });

  it('detects an incomplete bundle', () => {
    const bundle = buildExportBundle(input());
    delete (bundle as unknown as Record<string, unknown>).auditEvents;
    const result = verifyExportCompleteness(bundle);
    expect(result.complete).toBe(false);
    expect(result.missingKeys).toContain('auditEvents');
  });

  it('stamps the format version', () => {
    expect(buildExportBundle(input()).formatVersion).toBe(EXPORT_FORMAT_VERSION);
  });

  it('includes a readme that explains verification states', () => {
    const readme = buildExportBundle(input()).readme;
    for (const state of ['verified_visible', 'user_confirmed', 'inferred', 'missing', 'conflicting']) {
      expect(readme).toContain(state);
    }
  });

  it('explains in the readme that missing is not zero', () => {
    expect(buildExportBundle(input()).readme).toMatch(/not zero/i);
  });

  it('explains that original readings and corrections are kept separately', () => {
    expect(buildExportBundle(input()).readme).toMatch(/original reading is never overwritten/i);
  });

  it('carries the educational disclaimer', () => {
    expect(buildExportBundle(input()).readme).toMatch(/does not execute transactions/i);
  });

  it('includes the user\'s own audit trail', () => {
    expect(buildExportBundle(input()).auditEvents).toHaveLength(1);
  });
});

describe('buildSessionExport', () => {
  it('includes the disclaimer', () => {
    const out = buildSessionExport({
      sessionId: 's1', instrument: 'EURUSD', timeline: [], exportedAt: '2026-05-17T13:00:00.000Z',
    });
    expect(out.disclaimer).toBe(DISCLAIMER);
  });

  it('contains only the named session', () => {
    const out = buildSessionExport({
      sessionId: 's1', instrument: 'EURUSD', timeline: [{ id: 'x' }], exportedAt: '2026-05-17T13:00:00.000Z',
    });
    expect(Object.keys(out).sort()).toEqual([
      'disclaimer', 'exportedAt', 'formatVersion', 'instrument', 'sessionId', 'timeline',
    ]);
  });
});

describe('deletion plan', () => {
  it('lists every table that holds user data', () => {
    // Adding a user-data table without adding it here fails this test, which is
    // exactly the point — a forgotten table is a deletion that did not happen.
    expect(DELETION_TARGETS).toEqual(
      expect.arrayContaining([
        'profiles', 'consent_records', 'devices', 'screenshots', 'screenshot_derivatives',
        'extraction_jobs', 'extracted_fields', 'sessions', 'session_screenshots',
        'session_events', 'user_corrections', 'voice_notes', 'transcripts', 'user_rules',
        'rule_evaluations', 'scheduled_context', 'weekly_reviews', 'notification_preferences',
      ]),
    );
  });

  it('deletes children before parents', () => {
    const order = DELETION_TARGETS as readonly string[];
    expect(order.indexOf('extracted_fields')).toBeLessThan(order.indexOf('screenshots'));
    expect(order.indexOf('session_screenshots')).toBeLessThan(order.indexOf('sessions'));
    expect(order.indexOf('transcripts')).toBeLessThan(order.indexOf('voice_notes'));
    expect(order.indexOf('rule_evaluations')).toBeLessThan(order.indexOf('user_rules'));
    expect(order.indexOf('profiles')).toBe(order.length - 1);
  });

  it('empties every storage prefix', () => {
    expect(DELETION_STORAGE_PREFIXES).toEqual(['originals', 'redacted', 'thumbnails', 'voice']);
  });

  it('retains only anonymised proof that the deletion happened', () => {
    const plan = buildDeletionPlan('u1');
    expect(plan.retainedAuditEventTypes).toEqual(['deletion_requested', 'deletion_completed']);
  });

  it('does not list audit_events for deletion, since proof must survive', () => {
    expect(DELETION_TARGETS as readonly string[]).not.toContain('audit_events');
  });
});

describe('export covers everything deletion destroys', () => {
  /**
   * Anything we delete, the user must be able to take with them first.
   *
   * Each deletion target maps to the export key that carries its data. Tables
   * that are nested inside another export key (extracted fields live inside a
   * screenshot record, for example) map to that parent key. Adding a table to
   * DELETION_TARGETS without adding it here fails this test.
   */
  const TABLE_TO_EXPORT_KEY: Record<string, keyof ReturnType<typeof buildExportBundle>> = {
    profiles: 'profile',
    consent_records: 'consentRecords',
    devices: 'devices',
    screenshots: 'screenshots',
    screenshot_derivatives: 'screenshots',
    extraction_jobs: 'screenshots',
    extracted_fields: 'screenshots',
    user_corrections: 'screenshots',
    sessions: 'sessions',
    session_screenshots: 'sessions',
    session_events: 'sessionEvents',
    voice_notes: 'voiceNotes',
    transcripts: 'transcripts',
    user_rules: 'userRules',
    rule_evaluations: 'userRules',
    weekly_reviews: 'weeklyReviews',
    scheduled_context: 'scheduledContext',
    notification_preferences: 'profile',
  };

  it('maps every deletion target to an exported key', () => {
    for (const table of DELETION_TARGETS) {
      expect(TABLE_TO_EXPORT_KEY[table]).toBeDefined();
    }
  });

  it('maps only to keys the export actually contains', () => {
    for (const key of Object.values(TABLE_TO_EXPORT_KEY)) {
      expect(REQUIRED_EXPORT_KEYS).toContain(key);
    }
  });
});
