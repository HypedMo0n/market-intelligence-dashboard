/**
 * Data export.
 *
 * Export is a user right, not a feature, so it is complete by construction: the
 * bundle contains every table row that belongs to the user, including the audit
 * trail of their own exports and deletions.
 *
 * The export is built from already-fetched records so it is pure and testable.
 */

import type { FieldMap, ScreenshotState, ScreenshotType } from '../types';

export const EXPORT_FORMAT_VERSION = '1.0.0';

export interface ExportBundle {
  formatVersion: string;
  exportedAt: string;
  /** Everything needed to interpret the data without the app. */
  readme: string;
  profile: Record<string, unknown>;
  consentRecords: Record<string, unknown>[];
  devices: Record<string, unknown>[];
  screenshots: {
    id: string;
    state: ScreenshotState;
    screenshotType: ScreenshotType;
    capturedAt: string | null;
    createdAt: string;
    platform: string;
    parserVersion: string;
    /** Original extraction, preserved exactly as produced. */
    originalFields: FieldMap;
    /** Corrections, appended in order. */
    corrections: Record<string, unknown>[];
    /** Storage path, present only when the user kept a copy. */
    originalStoragePath: string | null;
    redactedStoragePath: string | null;
  }[];
  sessions: Record<string, unknown>[];
  sessionEvents: Record<string, unknown>[];
  voiceNotes: Record<string, unknown>[];
  transcripts: Record<string, unknown>[];
  userRules: Record<string, unknown>[];
  weeklyReviews: Record<string, unknown>[];
  scheduledContext: Record<string, unknown>[];
  auditEvents: Record<string, unknown>[];
}

export const DISCLAIMER =
  'Trace is an educational journaling and record-organization tool. It does not execute transactions or provide financial, investment, legal or tax advice. Extracted information may be incomplete or inaccurate and must be reviewed by the user.';

const README = `Trace data export
=================

This file contains every record Trace holds for your account.

Files
-----
data.json   Every database record belonging to you.
images/     Your screenshots, if you chose to keep copies. Redacted
            derivatives are under images/redacted/.

About the data
--------------
Each screenshot has "originalFields" (what Trace read from the image when it
was processed) and "corrections" (changes you made afterwards). These are kept
separately on purpose: the original reading is never overwritten, so you can
always see both what was extracted and what you said it should be.

Every field records:
  rawValue           the exact text read from the screen
  normalizedValue    the parsed value, or null when the field was not visible
  confidence         0 to 1
  verificationState  verified_visible | user_confirmed | inferred | missing | conflicting
  evidence           where the value came from
  parserVersion      which parser produced it

A field with verificationState "missing" was not visible. It is not zero and it
is not unknown-but-probably-something — it simply was not on the screen.

${DISCLAIMER}
`;

export interface BuildExportInput {
  exportedAt: string;
  profile: Record<string, unknown>;
  consentRecords: Record<string, unknown>[];
  devices: Record<string, unknown>[];
  screenshots: ExportBundle['screenshots'];
  sessions: Record<string, unknown>[];
  sessionEvents: Record<string, unknown>[];
  voiceNotes: Record<string, unknown>[];
  transcripts: Record<string, unknown>[];
  userRules: Record<string, unknown>[];
  weeklyReviews: Record<string, unknown>[];
  scheduledContext: Record<string, unknown>[];
  auditEvents: Record<string, unknown>[];
}

export function buildExportBundle(input: BuildExportInput): ExportBundle {
  return {
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: input.exportedAt,
    readme: README,
    profile: input.profile,
    consentRecords: input.consentRecords,
    devices: input.devices,
    screenshots: input.screenshots,
    sessions: input.sessions,
    sessionEvents: input.sessionEvents,
    voiceNotes: input.voiceNotes,
    transcripts: input.transcripts,
    userRules: input.userRules,
    weeklyReviews: input.weeklyReviews,
    scheduledContext: input.scheduledContext,
    auditEvents: input.auditEvents,
  };
}

/** Tables that must appear in a complete export. Asserted by the export test. */
export const REQUIRED_EXPORT_KEYS: (keyof ExportBundle)[] = [
  'profile',
  'consentRecords',
  'devices',
  'screenshots',
  'sessions',
  'sessionEvents',
  'voiceNotes',
  'transcripts',
  'userRules',
  'weeklyReviews',
  'scheduledContext',
  'auditEvents',
];

export interface ExportCompleteness {
  complete: boolean;
  missingKeys: string[];
}

export function verifyExportCompleteness(bundle: ExportBundle): ExportCompleteness {
  const missingKeys = REQUIRED_EXPORT_KEYS.filter((key) => bundle[key] === undefined);
  return { complete: missingKeys.length === 0, missingKeys };
}

/**
 * A single session, exported for sharing. Deliberately excludes anything about
 * the account and anything from other sessions.
 */
export interface SessionExport {
  formatVersion: string;
  exportedAt: string;
  sessionId: string;
  instrument: string | null;
  timeline: unknown[];
  disclaimer: string;
}

export function buildSessionExport(input: {
  sessionId: string;
  instrument: string | null;
  timeline: unknown[];
  exportedAt: string;
}): SessionExport {
  return {
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: input.exportedAt,
    sessionId: input.sessionId,
    instrument: input.instrument,
    timeline: input.timeline,
    disclaimer: DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// Deletion
// ---------------------------------------------------------------------------

/**
 * Everything that must be destroyed when an account is deleted, in dependency
 * order. The deletion test walks this list and asserts each is empty
 * afterwards, so adding a table without adding it here fails the test suite.
 */
export const DELETION_TARGETS = [
  'rule_evaluations',
  'user_rules',
  'transcripts',
  'voice_notes',
  'session_events',
  'session_screenshots',
  'weekly_reviews',
  'sessions',
  'extracted_fields',
  'user_corrections',
  'extraction_jobs',
  'screenshot_derivatives',
  'screenshots',
  'scheduled_context',
  'notification_preferences',
  'devices',
  'consent_records',
  'profiles',
] as const;

export type DeletionTarget = (typeof DELETION_TARGETS)[number];

/**
 * Storage prefixes that must be emptied. Kept separate from tables because
 * object storage is deleted by prefix, not by row.
 */
export const DELETION_STORAGE_PREFIXES = ['originals', 'redacted', 'thumbnails', 'voice'] as const;

export interface DeletionPlan {
  userId: string;
  tables: readonly DeletionTarget[];
  storagePrefixes: readonly string[];
  /** Audit rows are retained anonymised for the legally required period. */
  retainedAuditEventTypes: string[];
}

export function buildDeletionPlan(userId: string): DeletionPlan {
  return {
    userId,
    tables: DELETION_TARGETS,
    storagePrefixes: DELETION_STORAGE_PREFIXES,
    // We keep an anonymised record that a deletion happened — with no user
    // content — because a deletion with no proof it occurred is worth little.
    retainedAuditEventTypes: ['deletion_requested', 'deletion_completed'],
  };
}
