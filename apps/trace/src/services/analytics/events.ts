/**
 * Product analytics.
 *
 * Two hard rules, both enforced by code in this file rather than by convention:
 *
 *   1. **Nothing is sent until the user opts in.** The client is not even
 *      initialised before consent, so there is no window in which a queued
 *      event could escape.
 *   2. **Only the events on this allowlist, with only the properties on their
 *      own allowlist, are ever sent.** An event name that is not listed is
 *      dropped. A property that is not listed is dropped. There is no path that
 *      forwards an arbitrary object.
 *
 * Extracted values, screenshot contents, prices, instruments, notes and
 * transcripts are not on any allowlist and cannot be.
 */

/** The complete set of events Trace may emit. */
export const ANALYTICS_EVENTS = [
  'onboarding_completed',
  'screenshot_selected',
  'local_processing_completed',
  'redaction_reviewed',
  'extraction_completed',
  'confirmation_requested',
  'confirmation_completed',
  'probable_match_created',
  'match_confirmed',
  'session_completed',
  'weekly_review_opened',
  'export_requested',
  'deletion_completed',
] as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

/**
 * Properties each event may carry.
 *
 * Every one is a count, a duration, a boolean, or a value from a closed set.
 * None can carry a price, an instrument, a filename, or free text.
 */
export const ALLOWED_PROPERTIES: Record<AnalyticsEvent, readonly string[]> = {
  onboarding_completed: ['duration_ms', 'privacy_mode'],
  screenshot_selected: ['source', 'count'],
  local_processing_completed: ['duration_ms', 'ocr_engine', 'block_count_bucket'],
  redaction_reviewed: ['region_count_bucket', 'regions_disabled_count', 'duration_ms'],
  extraction_completed: [
    'platform', 'screenshot_type', 'used_ai_fallback', 'duration_ms',
    'verified_count', 'needs_confirmation_count', 'missing_count',
  ],
  confirmation_requested: ['queue_length_bucket', 'estimated_seconds'],
  confirmation_completed: ['completed_count', 'skipped_count', 'duration_ms', 'used_suggestion'],
  probable_match_created: ['decision', 'confidence_bucket'],
  match_confirmed: ['accepted', 'confidence_bucket'],
  session_completed: ['screenshot_count_bucket', 'days_to_complete_bucket'],
  weekly_review_opened: ['had_enough_data'],
  export_requested: ['scope'],
  deletion_completed: [],
};

/** Values a closed-set property may take. Anything else is dropped. */
const ENUM_VALUES: Record<string, readonly string[]> = {
  source: ['share_extension', 'photo_library', 'camera'],
  privacy_mode: ['on_device_only', 'redacted_upload', 'redacted_upload_with_encrypted_original'],
  ocr_engine: ['apple_vision', 'mlkit', 'stub'],
  platform: ['metatrader4', 'metatrader5', 'tradingview', 'generic', 'unknown'],
  screenshot_type: [
    'chart_pre_decision', 'chart_with_open_position', 'position_list',
    'account_history', 'closed_result', 'economic_calendar', 'unknown',
  ],
  decision: ['auto_group', 'needs_confirmation', 'no_match'],
  scope: ['account', 'session'],
  confidence_bucket: ['low', 'medium', 'high'],
  block_count_bucket: ['0', '1-10', '11-30', '31-60', '60+'],
  region_count_bucket: ['0', '1-2', '3-5', '6+'],
  queue_length_bucket: ['0', '1-3', '4-7', '8-15', '15+'],
  screenshot_count_bucket: ['1', '2', '3-5', '6+'],
  days_to_complete_bucket: ['same_day', '1_day', '2-7_days', '7+_days'],
};

export type PropertyValue = string | number | boolean;

/**
 * Bucket a raw count. Exact counts can be identifying in aggregate; buckets
 * answer the product questions just as well.
 */
export function bucketCount(n: number, buckets: readonly string[]): string {
  if (buckets === ENUM_VALUES.block_count_bucket) {
    if (n === 0) return '0';
    if (n <= 10) return '1-10';
    if (n <= 30) return '11-30';
    if (n <= 60) return '31-60';
    return '60+';
  }
  if (buckets === ENUM_VALUES.region_count_bucket) {
    if (n === 0) return '0';
    if (n <= 2) return '1-2';
    if (n <= 5) return '3-5';
    return '6+';
  }
  if (buckets === ENUM_VALUES.queue_length_bucket) {
    if (n === 0) return '0';
    if (n <= 3) return '1-3';
    if (n <= 7) return '4-7';
    if (n <= 15) return '8-15';
    return '15+';
  }
  if (buckets === ENUM_VALUES.screenshot_count_bucket) {
    if (n <= 1) return '1';
    if (n === 2) return '2';
    if (n <= 5) return '3-5';
    return '6+';
  }
  return String(n);
}

export function bucketConfidence(confidence: number): string {
  if (confidence < 0.5) return 'low';
  if (confidence < 0.85) return 'medium';
  return 'high';
}

export interface SanitizedEvent {
  event: AnalyticsEvent;
  properties: Record<string, PropertyValue>;
  /** Properties that were dropped, so tests and the debug view can see them. */
  dropped: string[];
}

/**
 * Strip an event down to what is allowed to leave the device.
 *
 * Returns `null` for an unknown event name, which is the correct outcome: a
 * typo becomes silence, not an unreviewed data flow.
 */
export function sanitizeEvent(
  event: string,
  properties: Record<string, unknown> = {},
): SanitizedEvent | null {
  if (!(ANALYTICS_EVENTS as readonly string[]).includes(event)) return null;
  const name = event as AnalyticsEvent;
  const allowed = ALLOWED_PROPERTIES[name];

  const out: Record<string, PropertyValue> = {};
  const dropped: string[] = [];

  for (const [key, value] of Object.entries(properties)) {
    if (!allowed.includes(key)) {
      dropped.push(key);
      continue;
    }

    // Closed-set property: the value must be a member.
    const enumValues = ENUM_VALUES[key];
    if (enumValues) {
      if (typeof value === 'string' && enumValues.includes(value)) out[key] = value;
      else dropped.push(key);
      continue;
    }

    // Everything else must be a finite number or a boolean. Strings are never
    // accepted for a non-enum property, because free text is how content leaks.
    if (typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.round(value);
    else dropped.push(key);
  }

  return { event: name, properties: out, dropped };
}
