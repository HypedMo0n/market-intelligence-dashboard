import { useQuery } from '@tanstack/react-query';
import { evaluateCompletion, nextStepForSession } from '@core/sessions/completion';
import { buildTimeline, type TimelineEntry, type TimelineScreenshot } from '@core/sessions/timeline';
import type { ScreenshotType, SessionEvent } from '@core/types';
import { getSupabase } from '../supabase';
import { applyCorrections, rowsToFieldMap, type CorrectionRow, type ExtractedFieldRow } from '../repositories/fields';

/** A session card, shaped for the list. */
export interface SessionCard {
  id: string;
  instrument: string | null;
  date: string;
  screenshotCount: number;
  complete: boolean;
  nextStep: string | null;
  needsConfirmationCount: number;
  missingCount: number;
  planCapturedAt: string | null;
  finalStateCaptured: boolean;
}

export const SESSIONS_QUERY_KEY = ['sessions'] as const;

function formatDate(iso: string | null): string {
  if (!iso) return 'No date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'No date';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export async function fetchSessions(): Promise<SessionCard[]> {
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('sessions')
    .select(`
      id, instrument, first_captured_at, last_captured_at, is_complete,
      completion_requirements, final_state_confirmed_by,
      session_screenshots(screenshot_id)
    `)
    .is('deleted_at', null)
    .order('last_captured_at', { ascending: false, nullsFirst: false })
    .limit(200);

  if (error) throw error;

  return (data ?? []).map((row) => {
    const requirements = Array.isArray(row.completion_requirements)
      ? (row.completion_requirements as { key: string; met: boolean; label: string; detail: string }[])
      : [];
    const pending = requirements.find((r) => !r.met);

    return {
      id: row.id as string,
      instrument: (row.instrument as string | null) ?? null,
      date: formatDate((row.last_captured_at as string | null) ?? (row.first_captured_at as string | null)),
      screenshotCount: ((row.session_screenshots ?? []) as unknown[]).length,
      complete: Boolean(row.is_complete),
      nextStep: pending ? pending.label : null,
      // Filled by the detail query; the list deliberately does not fetch every
      // field for every session just to render two pills.
      needsConfirmationCount: 0,
      missingCount: 0,
      planCapturedAt: formatDate(row.first_captured_at as string | null),
      finalStateCaptured: row.final_state_confirmed_by !== null,
    };
  });
}

export function useSessionsQuery() {
  return useQuery({ queryKey: SESSIONS_QUERY_KEY, queryFn: fetchSessions });
}

// ---------------------------------------------------------------------------
// Session detail
// ---------------------------------------------------------------------------

export interface SessionDetail {
  id: string;
  instrument: string | null;
  timeline: TimelineEntry[];
  complete: boolean;
  requirements: ReturnType<typeof evaluateCompletion>['requirements'];
  nextStep: { key: string; label: string } | null;
}

export async function fetchSessionDetail(sessionId: string): Promise<SessionDetail | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const [sessionResult, linkResult, eventResult] = await Promise.all([
    supabase.from('sessions').select('id, instrument, final_state_confirmed_by').eq('id', sessionId).single(),
    supabase
      .from('session_screenshots')
      .select('screenshot_id, position, screenshots(id, screenshot_type, captured_at, created_at, thumbnail_storage_path)')
      .eq('session_id', sessionId)
      .order('position'),
    supabase
      .from('session_events')
      .select('id, session_id, event_type, occurred_at, payload, actor')
      .eq('session_id', sessionId)
      .order('occurred_at'),
  ]);

  if (sessionResult.error) throw sessionResult.error;
  const session = sessionResult.data;
  if (!session) return null;

  const screenshotIds = (linkResult.data ?? []).map((row) => row.screenshot_id as string);

  const [fieldResult, correctionResult, voiceResult, contextResult] = await Promise.all([
    screenshotIds.length
      ? supabase
          .from('extracted_fields')
          .select('screenshot_id, field_key, raw_value, normalized_value, confidence, verification_state, extraction_method, parser_version, evidence, bounding_box, conflicting_candidates')
          .in('screenshot_id', screenshotIds)
      : Promise.resolve({ data: [], error: null }),
    screenshotIds.length
      ? supabase
          .from('user_corrections')
          .select('id, screenshot_id, field_key, previous_raw_value, corrected_raw_value, corrected_normalized_value, marked_missing, note, created_at')
          .in('screenshot_id', screenshotIds)
          .order('created_at')
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from('voice_notes')
      .select('id, screenshot_id, recorded_at, duration_ms, transcripts(text, confirmed_at, draft_tags, confirmed_tags)')
      .eq('session_id', sessionId),
    supabase
      .from('scheduled_context')
      .select('id, title, currency, scheduled_for, source_name, source_url, published_at')
      .eq('session_id', sessionId),
  ]);

  const fieldRows = (fieldResult.data ?? []) as ExtractedFieldRow[];
  const correctionRows = (correctionResult.data ?? []) as (CorrectionRow & {
    id: string;
    screenshot_id: string;
    previous_raw_value: string | null;
    note: string | null;
  })[];

  const screenshots: TimelineScreenshot[] = (linkResult.data ?? []).map((link) => {
    const shot = link.screenshots as unknown as {
      id: string;
      screenshot_type: ScreenshotType;
      captured_at: string | null;
      created_at: string;
      thumbnail_storage_path: string | null;
    };
    const ownFields = fieldRows.filter((f) => f.screenshot_id === shot.id);

    return {
      id: shot.id,
      screenshotType: shot.screenshot_type,
      capturedAt: shot.captured_at ?? shot.created_at,
      addedAt: shot.created_at,
      // The ORIGINAL extraction. Corrections are separate timeline entries.
      originalFields: rowsToFieldMap(ownFields),
      corrections: correctionRows
        .filter((c) => c.screenshot_id === shot.id)
        .map((c) => ({
          id: c.id,
          fieldKey: c.field_key as never,
          previousRaw: c.previous_raw_value,
          correctedRaw: c.corrected_raw_value,
          correctedNormalized: c.corrected_normalized_value,
          correctedAt: c.created_at,
          note: c.note ?? undefined,
        })),
      thumbnailUri: shot.thumbnail_storage_path ?? undefined,
    };
  });

  const timeline = buildTimeline({
    screenshots,
    voiceNotes: (voiceResult.data ?? []).map((note) => {
      const transcript = (note.transcripts as unknown as {
        text: string;
        confirmed_at: string | null;
        draft_tags: string[];
        confirmed_tags: string[];
      } | null);
      return {
        id: note.id as string,
        screenshotId: (note.screenshot_id as string | null) ?? null,
        recordedAt: note.recorded_at as string,
        durationMs: note.duration_ms as number,
        transcript: transcript?.text ?? null,
        transcriptConfirmed: Boolean(transcript?.confirmed_at),
        draftTags: transcript?.draft_tags ?? [],
        confirmedTags: transcript?.confirmed_tags ?? [],
      };
    }),
    events: (eventResult.data ?? []) as unknown as SessionEvent[],
    scheduledContext: (contextResult.data ?? []).map((ctx) => ({
      id: ctx.id as string,
      occurredAt: ctx.scheduled_for as string,
      title: ctx.title as string,
      currency: ctx.currency as string,
      sourceName: ctx.source_name as string,
      publishedAt: ctx.published_at as string,
      sourceUrl: (ctx.source_url as string | null) ?? undefined,
    })),
    reviews: [],
  });

  const completion = evaluateCompletion({
    screenshots: screenshots.map((shot) => ({
      id: shot.id,
      screenshotType: shot.screenshotType,
      // Completion is judged on the CORRECTED view: a user who confirmed the
      // instrument has confirmed it, regardless of what the parser read.
      fields: applyCorrections(
        shot.originalFields,
        correctionRows.filter((c) => c.screenshot_id === shot.id),
      ),
      capturedAt: shot.capturedAt,
      userConfirmedKeys: correctionRows
        .filter((c) => c.screenshot_id === shot.id)
        .map((c) => c.field_key),
    })),
    userConfirmedFinalState: session.final_state_confirmed_by === 'user',
  });

  return {
    id: session.id as string,
    instrument: (session.instrument as string | null) ?? null,
    timeline,
    complete: completion.complete,
    requirements: completion.requirements,
    nextStep: nextStepForSession(completion),
  };
}

export function useSessionDetailQuery(sessionId: string) {
  return useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => fetchSessionDetail(sessionId),
    enabled: Boolean(sessionId),
  });
}
