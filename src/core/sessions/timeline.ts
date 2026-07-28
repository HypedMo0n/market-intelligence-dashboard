/**
 * Immutable session timeline construction.
 *
 * The timeline is built from append-only events. A correction does not replace
 * the original extraction — it appears *after* it, so the record shows both
 * what Trace read and what the user said it should be. That difference is the
 * most valuable thing in the journal.
 */

import type { ExtractedField, FieldKey, FieldMap, ScreenshotType, SessionEvent } from '../types';

export type TimelineEntryKind =
  | 'screenshot'
  | 'extraction'
  | 'correction'
  | 'voice_note'
  | 'change'
  | 'scheduled_context'
  | 'final_state'
  | 'review';

export interface TimelineEntry {
  id: string;
  kind: TimelineEntryKind;
  occurredAt: string;
  title: string;
  /** Never speculative. Only what was read, corrected, or stated. */
  body?: string;
  screenshotId?: string;
  /** Field-level details rendered as a labelled list. */
  fields?: { key: FieldKey; label: string; display: string; state: ExtractedField['verificationState'] }[];
  /** Present on `change` entries: what moved between two screenshots. */
  changes?: { key: FieldKey; label: string; before: string; after: string }[];
  meta?: Record<string, unknown>;
}

export interface TimelineScreenshot {
  id: string;
  screenshotType: ScreenshotType;
  capturedAt: string;
  addedAt: string;
  /** The extraction as it was originally produced. Never mutated. */
  originalFields: FieldMap;
  /** Corrections applied on top, newest last. */
  corrections: {
    id: string;
    fieldKey: FieldKey;
    previousRaw: string | null;
    correctedRaw: string;
    correctedNormalized: unknown;
    correctedAt: string;
    note?: string;
  }[];
  thumbnailUri?: string;
}

export interface TimelineVoiceNote {
  id: string;
  screenshotId: string | null;
  recordedAt: string;
  durationMs: number;
  /** Transcript is a draft until the user confirms it. */
  transcript: string | null;
  transcriptConfirmed: boolean;
  draftTags: string[];
  confirmedTags: string[];
}

export interface TimelineScheduledContext {
  id: string;
  occurredAt: string;
  title: string;
  currency: string;
  sourceName: string;
  publishedAt: string;
  sourceUrl?: string;
}

export interface BuildTimelineInput {
  screenshots: TimelineScreenshot[];
  voiceNotes: TimelineVoiceNote[];
  events: SessionEvent[];
  scheduledContext: TimelineScheduledContext[];
  reviews: { id: string; reviewedAt: string; note: string }[];
}

export const FIELD_LABELS: Record<FieldKey, string> = {
  platform: 'Platform',
  instrument: 'Instrument',
  timeframe: 'Timeframe',
  direction: 'Direction',
  entry_value: 'Entry',
  current_price: 'Price shown',
  target_price: 'Target shown',
  stop_price: 'Stop shown',
  size: 'Size',
  position_state: 'State',
  displayed_pl: 'P/L shown',
  screenshot_timestamp: 'Timestamp on screen',
  broker_label: 'Broker',
  account_currency: 'Account currency',
};

/** Render a normalized value for display. Missing is explicit, never blank. */
export function displayValue(field: ExtractedField | undefined): string {
  if (!field || field.normalizedValue === null) return 'Not visible';
  const v = field.normalizedValue;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && v !== null && 'amount' in (v as Record<string, unknown>)) {
    const money = v as { amount: number; currency: string | null };
    return money.currency ? `${money.amount} ${money.currency}` : String(money.amount);
  }
  return JSON.stringify(v);
}

function fieldRows(fields: FieldMap) {
  return (Object.keys(FIELD_LABELS) as FieldKey[])
    .map((key) => ({ key, field: fields[key] }))
    .filter(({ field }) => !!field)
    .map(({ key, field }) => ({
      key,
      label: FIELD_LABELS[key],
      display: displayValue(field),
      state: field!.verificationState,
    }));
}

/**
 * Compare consecutive screenshots and describe what visibly changed.
 * Only compares fields where BOTH have a value — an appearing or disappearing
 * field is not a "change", it is a difference in what was on screen.
 */
export function diffScreenshots(
  before: TimelineScreenshot,
  after: TimelineScreenshot,
): TimelineEntry['changes'] {
  const changes: NonNullable<TimelineEntry['changes']> = [];
  for (const key of Object.keys(FIELD_LABELS) as FieldKey[]) {
    const fb = before.originalFields[key];
    const fa = after.originalFields[key];
    if (!fb || !fa) continue;
    if (fb.normalizedValue === null || fa.normalizedValue === null) continue;
    const b = displayValue(fb);
    const a = displayValue(fa);
    if (b !== a) changes.push({ key, label: FIELD_LABELS[key], before: b, after: a });
  }
  return changes.length > 0 ? changes : undefined;
}

/**
 * Build the ordered, immutable timeline.
 *
 * Ordering is by `occurredAt` ascending, with a stable tiebreak on entry kind so
 * an extraction always renders directly under its screenshot.
 */
export function buildTimeline(input: BuildTimelineInput): TimelineEntry[] {
  const entries: TimelineEntry[] = [];

  const ordered = [...input.screenshots].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));

  ordered.forEach((shot, index) => {
    entries.push({
      id: `shot:${shot.id}`,
      kind: 'screenshot',
      occurredAt: shot.capturedAt,
      title: index === 0 ? 'First screenshot' : `Screenshot ${index + 1}`,
      screenshotId: shot.id,
      meta: { screenshotType: shot.screenshotType, thumbnailUri: shot.thumbnailUri },
    });

    entries.push({
      id: `extract:${shot.id}`,
      kind: 'extraction',
      occurredAt: shot.capturedAt,
      title: 'What Trace read',
      screenshotId: shot.id,
      fields: fieldRows(shot.originalFields),
    });

    for (const correction of shot.corrections) {
      entries.push({
        id: `correction:${correction.id}`,
        kind: 'correction',
        occurredAt: correction.correctedAt,
        title: `You corrected ${FIELD_LABELS[correction.fieldKey]}`,
        body: correction.note,
        screenshotId: shot.id,
        changes: [
          {
            key: correction.fieldKey,
            label: FIELD_LABELS[correction.fieldKey],
            before: correction.previousRaw ?? 'Not visible',
            after: correction.correctedRaw,
          },
        ],
      });
    }

    if (index > 0) {
      const changes = diffScreenshots(ordered[index - 1], shot);
      if (changes) {
        entries.push({
          id: `change:${shot.id}`,
          kind: 'change',
          occurredAt: shot.capturedAt,
          title: 'What changed since the previous screenshot',
          screenshotId: shot.id,
          changes,
        });
      }
    }
  });

  for (const note of input.voiceNotes) {
    entries.push({
      id: `voice:${note.id}`,
      kind: 'voice_note',
      occurredAt: note.recordedAt,
      title: note.transcriptConfirmed ? 'Your note' : 'Your note (draft transcript)',
      body: note.transcript ?? 'Audio only — no transcript.',
      screenshotId: note.screenshotId ?? undefined,
      meta: {
        durationMs: note.durationMs,
        // Draft tags are clearly separated from tags the user confirmed.
        draftTags: note.confirmedTags.length > 0 ? [] : note.draftTags,
        confirmedTags: note.confirmedTags,
        transcriptConfirmed: note.transcriptConfirmed,
      },
    });
  }

  for (const ctx of input.scheduledContext) {
    entries.push({
      id: `sched:${ctx.id}`,
      kind: 'scheduled_context',
      occurredAt: ctx.occurredAt,
      title: 'Scheduled event during this session',
      // Careful wording: co-occurrence, never causation.
      body: `${ctx.title} (${ctx.currency}) was scheduled during the time covered by this session. Source: ${ctx.sourceName}, published ${ctx.publishedAt}.`,
      meta: { sourceUrl: ctx.sourceUrl, sourceName: ctx.sourceName },
    });
  }

  const finalEvent = input.events.find((e) => e.type === 'session_completed');
  if (finalEvent) {
    entries.push({
      id: `final:${finalEvent.id}`,
      kind: 'final_state',
      occurredAt: finalEvent.occurredAt,
      title: 'Final state recorded',
      body: typeof finalEvent.payload.detail === 'string' ? finalEvent.payload.detail : undefined,
      meta: { actor: finalEvent.actor },
    });
  }

  for (const review of input.reviews) {
    entries.push({
      id: `review:${review.id}`,
      kind: 'review',
      occurredAt: review.reviewedAt,
      title: 'Your review',
      body: review.note,
    });
  }

  const kindOrder: Record<TimelineEntryKind, number> = {
    screenshot: 0,
    extraction: 1,
    change: 2,
    correction: 3,
    voice_note: 4,
    scheduled_context: 5,
    final_state: 6,
    review: 7,
  };

  return entries.sort((a, b) => {
    const t = a.occurredAt.localeCompare(b.occurredAt);
    if (t !== 0) return t;
    return kindOrder[a.kind] - kindOrder[b.kind];
  });
}
