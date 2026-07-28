import { useQuery } from '@tanstack/react-query';
import { buildBacklog, buildBurst, type FocusItem } from '@core/focus/queue';
import type { FieldMap } from '@core/types';
import { getSupabase } from '../supabase';
import { rowsToFieldMap } from '../repositories/fields';

/**
 * Inbox data.
 *
 * The query does the joining and shaping so the screen stays declarative, and
 * so the "how many things need me, and how long will that take" numbers come
 * from the same focus-queue logic the review flow uses. Two different estimates
 * on two different screens is how a user learns not to trust either.
 */

export interface InboxItem {
  screenshotId: string;
  instrument: string | null;
  fieldCount: number;
}

export interface InboxMatch {
  id: string;
  instrument: string | null;
  reasonsFor: string[];
  reasonsAgainst: string[];
}

export interface InboxFailure {
  screenshotId: string;
  reason: string;
}

export interface InboxData {
  needsConfirmation: InboxItem[];
  probableMatches: InboxMatch[];
  unsupported: { screenshotId: string }[];
  failed: InboxFailure[];
  duplicates: { id: string; memberIds: string[] }[];
  totalActionable: number;
  /** Estimated seconds for the next burst, from the shared focus-queue logic. */
  estimatedSeconds: number;
  backlog: FocusItem[];
}

export const INBOX_QUERY_KEY = ['inbox'] as const;

export async function fetchInbox(): Promise<InboxData> {
  const supabase = getSupabase();
  if (!supabase) return emptyInbox();

  const [screenshotsResult, fieldsResult, duplicatesResult] = await Promise.all([
    supabase
      .from('screenshots')
      .select('id, state, screenshot_type, platform, failure_message, needs_confirmation_count')
      .in('state', ['needs_confirmation', 'unmatched', 'failed', 'redaction_review'])
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('extracted_fields')
      .select('screenshot_id, field_key, raw_value, normalized_value, confidence, verification_state, extraction_method, parser_version, evidence, bounding_box, conflicting_candidates')
      .in('verification_state', ['inferred', 'conflicting'])
      .limit(1000),
    supabase
      .from('duplicate_groups')
      .select('id, duplicate_group_members(screenshot_id)')
      .is('resolved_at', null)
      .limit(50),
  ]);

  if (screenshotsResult.error) throw screenshotsResult.error;

  const screenshots = screenshotsResult.data ?? [];
  const fieldRows = fieldsResult.data ?? [];

  // Group the field rows by screenshot so the backlog builder sees the same
  // shape the extraction pipeline produces.
  const fieldsByScreenshot = new Map<string, FieldMap>();
  for (const row of fieldRows) {
    const id = row.screenshot_id as string;
    const existing = fieldsByScreenshot.get(id) ?? {};
    fieldsByScreenshot.set(id, { ...existing, ...rowsToFieldMap([row]) });
  }

  const duplicates = (duplicatesResult.data ?? []).map((group) => ({
    id: group.id as string,
    memberIds: ((group.duplicate_group_members ?? []) as { screenshot_id: string }[]).map((m) => m.screenshot_id),
  }));

  const failed = screenshots
    .filter((s) => s.state === 'failed')
    .map((s) => ({
      screenshotId: s.id as string,
      reason: (s.failure_message as string | null) ?? 'Trace could not finish reading this screenshot.',
    }));

  const unsupported = screenshots
    .filter((s) => s.screenshot_type === 'unknown' && s.state !== 'failed')
    .map((s) => ({ screenshotId: s.id as string }));

  const needsConfirmation = screenshots
    .filter((s) => s.state === 'needs_confirmation')
    .map((s) => {
      const fields = fieldsByScreenshot.get(s.id as string) ?? {};
      const instrumentValue = fields.instrument?.normalizedValue;
      return {
        screenshotId: s.id as string,
        instrument: typeof instrumentValue === 'string' ? instrumentValue : null,
        fieldCount: Object.keys(fields).length,
      };
    })
    .filter((item) => item.fieldCount > 0);

  const backlog = buildBacklog({
    screenshots: screenshots.map((s) => ({
      id: s.id as string,
      fields: fieldsByScreenshot.get(s.id as string) ?? {},
      state: s.state as string,
      autoAppliedKeys: [],
    })),
    proposedMatches: [],
    duplicateGroups: duplicates,
    failedScreenshotIds: failed.map((f) => f.screenshotId),
    redactionPendingIds: screenshots.filter((s) => s.state === 'redaction_review').map((s) => s.id as string),
  });

  const burst = buildBurst(backlog);

  return {
    needsConfirmation,
    probableMatches: [],
    unsupported,
    failed,
    duplicates,
    totalActionable: backlog.length,
    estimatedSeconds: burst.estimatedSeconds,
    backlog,
  };
}

function emptyInbox(): InboxData {
  return {
    needsConfirmation: [],
    probableMatches: [],
    unsupported: [],
    failed: [],
    duplicates: [],
    totalActionable: 0,
    estimatedSeconds: 0,
    backlog: [],
  };
}

export function useInboxQuery() {
  return useQuery({ queryKey: INBOX_QUERY_KEY, queryFn: fetchInbox });
}
