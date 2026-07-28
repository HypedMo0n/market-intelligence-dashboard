import { useQuery } from '@tanstack/react-query';
import * as Localization from 'expo-localization';
import { buildWeeklyReview, type ReviewInput, type WeeklyReview } from '@core/review';
import type { FieldKey, ScreenshotType } from '@core/types';
import { getSupabase } from '../supabase';

/**
 * Weekly review data.
 *
 * Everything is computed from rows the user owns, in their own timezone. There
 * is no cross-user comparison anywhere in this query, and there is no path that
 * could add one without changing the SQL.
 */

export const REVIEW_QUERY_KEY = ['weekly-review'] as const;

export async function fetchWeeklyReview(): Promise<WeeklyReview | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const since = new Date(Date.now() - 21 * 24 * 60 * 60 * 1000).toISOString();

  const [sessionResult, screenshotResult, fieldResult, correctionResult, ruleResult] = await Promise.all([
    supabase
      .from('sessions')
      .select('id, created_at, is_complete, reviewed_at, first_captured_at, last_captured_at, final_state_confirmed_by, session_screenshots(screenshot_id)')
      .gte('created_at', since)
      .is('deleted_at', null),
    supabase
      .from('screenshots')
      .select('id, created_at, screenshot_type')
      .gte('created_at', since)
      .is('deleted_at', null),
    supabase
      .from('extracted_fields')
      .select('screenshot_id, field_key, verification_state')
      .eq('verification_state', 'missing'),
    supabase
      .from('user_corrections')
      .select('id, screenshot_id, created_at')
      .gte('created_at', since),
    supabase.from('user_rules').select('id, updated_at').gte('updated_at', since),
  ]);

  if (sessionResult.error) throw sessionResult.error;

  const missingByScreenshot = new Map<string, FieldKey[]>();
  for (const row of fieldResult.data ?? []) {
    const id = row.screenshot_id as string;
    missingByScreenshot.set(id, [...(missingByScreenshot.get(id) ?? []), row.field_key as FieldKey]);
  }

  const correctionsByScreenshot = new Map<string, number>();
  for (const row of correctionResult.data ?? []) {
    const id = row.screenshot_id as string;
    correctionsByScreenshot.set(id, (correctionsByScreenshot.get(id) ?? 0) + 1);
  }

  const input: ReviewInput = {
    sessions: (sessionResult.data ?? []).map((row) => ({
      id: row.id as string,
      createdAt: row.created_at as string,
      complete: Boolean(row.is_complete),
      reviewedAt: (row.reviewed_at as string | null) ?? null,
      planCapturedAt: (row.first_captured_at as string | null) ?? null,
      lastCapturedAt: (row.last_captured_at as string | null) ?? null,
      screenshotCount: ((row.session_screenshots ?? []) as unknown[]).length,
      finalStateRecorded: row.final_state_confirmed_by !== null,
    })),
    screenshots: (screenshotResult.data ?? []).map((row) => ({
      id: row.id as string,
      createdAt: row.created_at as string,
      screenshotType: row.screenshot_type as ScreenshotType,
      missingFieldKeys: missingByScreenshot.get(row.id as string) ?? [],
      correctionCount: correctionsByScreenshot.get(row.id as string) ?? 0,
    })),
    ruleChanges: (ruleResult.data ?? []).map((row) => ({
      ruleId: row.id as string,
      changedAt: row.updated_at as string,
    })),
  };

  const timezone = Localization.getCalendars()[0]?.timeZone ?? 'UTC';
  return buildWeeklyReview(input, new Date(), timezone);
}

export function useReviewQuery() {
  return useQuery({ queryKey: REVIEW_QUERY_KEY, queryFn: fetchWeeklyReview });
}
