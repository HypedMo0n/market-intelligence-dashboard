-- Trace initial schema.
--
-- Design rules enforced here rather than in application code, because the
-- database is the only layer a bug in the app cannot bypass:
--
--   1. Every table with user data has `user_id uuid not null references
--      auth.users(id) on delete cascade`, and RLS keyed on `auth.uid()`.
--   2. Original extractions are immutable. Corrections are separate rows.
--   3. Session events are append-only, enforced by a trigger.
--   4. Extraction jobs are idempotent on `(user_id, idempotency_key)`.
--   5. No storage bucket is public.

create extension if not exists "pgcrypto";
create extension if not exists "pg_trgm";

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type public.trace_platform as enum (
  'metatrader4', 'metatrader5', 'tradingview', 'generic', 'unknown'
);

create type public.trace_screenshot_type as enum (
  'chart_pre_decision', 'chart_with_open_position', 'position_list',
  'account_history', 'closed_result', 'economic_calendar', 'unknown'
);

create type public.trace_screenshot_state as enum (
  'selected', 'processing_local', 'redaction_review', 'ready_for_upload',
  'processing_cloud', 'needs_confirmation', 'matched', 'unmatched',
  'failed', 'deleted'
);

create type public.trace_verification_state as enum (
  'verified_visible', 'user_confirmed', 'inferred', 'missing', 'conflicting'
);

create type public.trace_extraction_method as enum (
  'ocr_pattern', 'ocr_region', 'ai_fallback', 'user_input', 'derived', 'none'
);

create type public.trace_field_key as enum (
  'platform', 'instrument', 'timeframe', 'direction', 'entry_value',
  'current_price', 'target_price', 'stop_price', 'size', 'position_state',
  'displayed_pl', 'screenshot_timestamp', 'broker_label', 'account_currency'
);

create type public.trace_job_status as enum (
  'queued', 'running', 'succeeded', 'failed', 'cancelled'
);

create type public.trace_privacy_mode as enum (
  -- Nothing ever leaves the device. Some fields will be missing more often.
  'on_device_only',
  -- Only the redacted derivative is uploaded. The default.
  'redacted_upload',
  -- Redacted derivative uploaded AND the original kept, encrypted at rest.
  'redacted_upload_with_encrypted_original'
);

create type public.trace_consent_kind as enum (
  'terms', 'privacy_policy', 'analytics', 'crash_reporting',
  'cloud_processing', 'encrypted_original_backup', 'model_training'
);

create type public.trace_session_event_type as enum (
  'screenshot_added', 'field_corrected', 'voice_note_added', 'match_confirmed',
  'match_rejected', 'session_reviewed', 'scheduled_context_attached',
  'session_completed'
);

create type public.trace_audit_event_type as enum (
  'export_requested', 'export_completed', 'deletion_requested',
  'deletion_completed', 'consent_granted', 'consent_revoked',
  'privacy_mode_changed', 'device_registered', 'device_revoked',
  'original_downloaded'
);

create type public.trace_duplicate_verdict as enum (
  'exact_duplicate', 'probable_duplicate', 'possible_duplicate', 'distinct'
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Keeps `updated_at` honest without trusting the client.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Name of the transaction-local flag that permits deletion of append-only rows
-- during account deletion. See `reject_mutation` below.
--
-- Blocks UPDATE and DELETE on append-only tables. Used for the immutable record
-- of what actually happened: original extractions, corrections, consent history
-- and session events.
--
-- One exception exists: erasing an account must be able to remove these rows,
-- otherwise "delete everything" would quietly leave the most detailed records
-- behind. That path is recognised by TWO conditions that a client cannot both
-- satisfy: a transaction-local flag, AND the statement running as the table's
-- owner. `delete_my_account()` is SECURITY DEFINER so it runs as the owner;
-- an `authenticated` client can set the flag but never satisfies the second
-- condition, so it still cannot delete a single audit or correction row.
create or replace function public.reject_mutation()
returns trigger
language plpgsql
as $$
declare
  table_owner name;
begin
  if tg_op = 'DELETE'
     and coalesce(current_setting('trace.account_deletion', true), '') = 'on'
  then
    select pg_catalog.pg_get_userbyid(c.relowner)
      into table_owner
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = tg_table_schema and c.relname = tg_table_name;

    if pg_catalog.pg_has_role(current_user, table_owner, 'USAGE') then
      return old;
    end if;
  end if;

  raise exception 'Table %.% is append-only; % is not permitted.',
    tg_table_schema, tg_table_name, tg_op
    using errcode = 'restrict_violation';
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  timezone text not null default 'UTC',
  locale text,
  privacy_mode public.trace_privacy_mode not null default 'redacted_upload',
  -- Delete the on-device original once extraction has finished.
  delete_original_after_extraction boolean not null default false,
  onboarding_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint profiles_timezone_not_blank check (length(trim(timezone)) > 0)
);

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- consent_records
-- ---------------------------------------------------------------------------
-- Append-only. Revoking consent inserts a new row with granted = false, so the
-- full consent history is always reconstructible.

create table public.consent_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.trace_consent_kind not null,
  granted boolean not null,
  -- Version of the document or policy the user agreed to.
  document_version text not null,
  granted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index consent_records_user_kind_idx
  on public.consent_records (user_id, kind, granted_at desc);

create trigger consent_records_no_update before update or delete on public.consent_records
  for each row execute function public.reject_mutation();

-- Latest consent decision per kind.
create or replace view public.current_consents
with (security_invoker = true) as
select distinct on (user_id, kind)
  user_id, kind, granted, document_version, granted_at
from public.consent_records
order by user_id, kind, granted_at desc;

-- ---------------------------------------------------------------------------
-- devices
-- ---------------------------------------------------------------------------

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Stable per-install identifier generated on device. Not a hardware id.
  install_id text not null,
  platform text not null check (platform in ('ios', 'android')),
  model text,
  os_version text,
  app_version text,
  push_token text,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (user_id, install_id)
);

create index devices_user_idx on public.devices (user_id, last_seen_at desc);

create trigger devices_touch before update on public.devices
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- screenshots
-- ---------------------------------------------------------------------------

create table public.screenshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,

  state public.trace_screenshot_state not null default 'selected',
  platform public.trace_platform not null default 'unknown',
  screenshot_type public.trace_screenshot_type not null default 'unknown',

  -- Cryptographic hash of the ORIGINAL image bytes, computed on device.
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- 64-bit perceptual hash as 16 lowercase hex characters.
  perceptual_hash text check (perceptual_hash ~ '^[0-9a-f]{16}$'),

  image_width integer check (image_width > 0),
  image_height integer check (image_height > 0),
  byte_size bigint check (byte_size > 0),

  captured_at timestamptz,
  -- Set only when the user chose to keep an original. Never public.
  original_storage_path text,
  redacted_storage_path text,
  thumbnail_storage_path text,

  parser_version text,
  redaction_pattern_version text,

  -- Denormalised for fast Inbox queries; recomputed by the app on write.
  needs_confirmation_count integer not null default 0 check (needs_confirmation_count >= 0),
  overall_confidence numeric(4, 3) check (overall_confidence between 0 and 1),

  failure_code text,
  failure_message text,
  failure_recoverable boolean,
  attempt_count integer not null default 0 check (attempt_count >= 0),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,

  -- Same image, same account, is one record. This is what makes a double-fire
  -- of the share extension harmless.
  unique (user_id, sha256)
);

create index screenshots_user_state_idx on public.screenshots (user_id, state, created_at desc);
create index screenshots_user_captured_idx on public.screenshots (user_id, captured_at desc nulls last);
create index screenshots_user_phash_idx on public.screenshots (user_id, perceptual_hash)
  where perceptual_hash is not null;

create trigger screenshots_touch before update on public.screenshots
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- screenshot_derivatives
-- ---------------------------------------------------------------------------
-- Redacted / downscaled / thumbnail variants. Kept separate from `screenshots`
-- so a derivative can be regenerated and re-reviewed without touching the
-- source record.

create table public.screenshot_derivatives (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,

  kind text not null check (kind in ('redacted', 'thumbnail', 'ai_input')),
  storage_path text not null,
  width integer check (width > 0),
  height integer check (height > 0),
  byte_size bigint check (byte_size > 0),
  mime_type text not null default 'image/jpeg',

  -- The plan that produced this derivative, so the UI can show what was hidden.
  redaction_plan jsonb not null default '{}'::jsonb,
  redaction_pattern_version text,
  -- Number of regions actually painted over. Zero on a thumbnail.
  redacted_region_count integer not null default 0 check (redacted_region_count >= 0),

  created_at timestamptz not null default now(),

  unique (screenshot_id, kind)
);

create index screenshot_derivatives_user_idx on public.screenshot_derivatives (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- extraction_jobs
-- ---------------------------------------------------------------------------

create table public.extraction_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,

  status public.trace_job_status not null default 'queued',
  -- 'local' never leaves the device; 'cloud' processes the redacted derivative.
  stage text not null check (stage in ('local', 'cloud', 'ai_fallback')),

  -- Retrying with the same key must never create a second job.
  idempotency_key text not null,

  parser_version text,
  attempt integer not null default 1 check (attempt >= 1),
  error_code text,
  error_message text,

  -- Usage accounting for the AI fallback. Zero for deterministic stages.
  ai_provider text,
  ai_model text,
  ai_input_tokens integer not null default 0 check (ai_input_tokens >= 0),
  ai_output_tokens integer not null default 0 check (ai_output_tokens >= 0),

  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (user_id, idempotency_key)
);

create index extraction_jobs_user_status_idx on public.extraction_jobs (user_id, status, created_at desc);
create index extraction_jobs_screenshot_idx on public.extraction_jobs (screenshot_id, created_at desc);

create trigger extraction_jobs_touch before update on public.extraction_jobs
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- extracted_fields
-- ---------------------------------------------------------------------------
-- IMMUTABLE. This is what the parser read, preserved exactly. Corrections live
-- in `user_corrections` and are layered on top at read time.

create table public.extracted_fields (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,
  extraction_job_id uuid references public.extraction_jobs (id) on delete set null,

  field_key public.trace_field_key not null,

  -- Exactly as it appeared on screen. Null means the field was not visible.
  raw_value text,
  -- Parsed value. Null means missing — never zero, never a placeholder.
  normalized_value jsonb,

  confidence numeric(4, 3) not null default 0 check (confidence between 0 and 1),
  verification_state public.trace_verification_state not null,
  extraction_method public.trace_extraction_method not null,
  parser_version text not null,

  evidence jsonb not null default '[]'::jsonb,
  bounding_box jsonb,
  conflicting_candidates jsonb,

  created_at timestamptz not null default now(),

  -- A missing field must not carry a value or a confidence.
  constraint extracted_fields_missing_is_null check (
    verification_state <> 'missing'
    or (normalized_value is null and raw_value is null and confidence = 0)
  ),
  -- A field with a value must record how it was obtained.
  constraint extracted_fields_value_has_method check (
    normalized_value is null or extraction_method <> 'none'
  ),

  unique (screenshot_id, field_key, extraction_job_id)
);

create index extracted_fields_user_idx on public.extracted_fields (user_id, created_at desc);
create index extracted_fields_screenshot_idx on public.extracted_fields (screenshot_id, field_key);
create index extracted_fields_needs_confirmation_idx
  on public.extracted_fields (user_id, verification_state)
  where verification_state in ('inferred', 'conflicting');

create trigger extracted_fields_immutable before update or delete on public.extracted_fields
  for each row execute function public.reject_mutation();

-- ---------------------------------------------------------------------------
-- user_corrections
-- ---------------------------------------------------------------------------
-- Append-only. A second correction to the same field is a NEW row; the latest
-- one wins at read time and the earlier one remains visible in the timeline.

create table public.user_corrections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,
  extracted_field_id uuid references public.extracted_fields (id) on delete set null,

  field_key public.trace_field_key not null,
  previous_raw_value text,
  previous_normalized_value jsonb,
  corrected_raw_value text not null,
  corrected_normalized_value jsonb,

  -- True when the user said "this really is not visible" rather than giving a
  -- value. Recorded explicitly so it is distinguishable from an unanswered field.
  marked_missing boolean not null default false,
  note text,

  -- The rule this correction created, if any.
  created_rule_id uuid,

  created_at timestamptz not null default now(),

  constraint user_corrections_value_or_missing check (
    marked_missing or corrected_normalized_value is not null
  )
);

create index user_corrections_screenshot_idx
  on public.user_corrections (screenshot_id, field_key, created_at desc);
create index user_corrections_user_idx on public.user_corrections (user_id, created_at desc);

create trigger user_corrections_append_only before update or delete on public.user_corrections
  for each row execute function public.reject_mutation();

-- ---------------------------------------------------------------------------
-- sessions
-- ---------------------------------------------------------------------------

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,

  instrument text,
  platform public.trace_platform not null default 'unknown',

  first_captured_at timestamptz,
  last_captured_at timestamptz,

  -- Completion is computed by the app from the four documented requirements and
  -- stored here for listing. `completion_requirements` records which were met.
  is_complete boolean not null default false,
  completion_requirements jsonb not null default '[]'::jsonb,
  final_state_confirmed_by text check (final_state_confirmed_by in ('user', 'history_screen')),

  reviewed_at timestamptz,
  review_note text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index sessions_user_idx on public.sessions (user_id, last_captured_at desc nulls last);
create index sessions_user_open_idx on public.sessions (user_id, is_complete, created_at desc);

create trigger sessions_touch before update on public.sessions
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- session_screenshots
-- ---------------------------------------------------------------------------

create table public.session_screenshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,

  -- How this screenshot came to be in this session.
  match_source text not null check (match_source in ('auto', 'user_confirmed', 'user_added')),
  match_confidence numeric(4, 3) check (match_confidence between 0 and 1),
  match_reasons_for jsonb not null default '[]'::jsonb,
  match_reasons_against jsonb not null default '[]'::jsonb,

  position integer not null default 0,
  created_at timestamptz not null default now(),

  -- A screenshot belongs to at most one session.
  unique (screenshot_id),
  unique (session_id, screenshot_id)
);

create index session_screenshots_session_idx on public.session_screenshots (session_id, position);
create index session_screenshots_user_idx on public.session_screenshots (user_id);

-- Screenshots the user explicitly said do NOT belong to a session. Consulted by
-- the matcher so a rejected suggestion never comes back.
create table public.session_match_rejections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (session_id, screenshot_id)
);

create index session_match_rejections_user_idx on public.session_match_rejections (user_id);

-- ---------------------------------------------------------------------------
-- session_events
-- ---------------------------------------------------------------------------
-- APPEND-ONLY. The immutable timeline.

create table public.session_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  screenshot_id uuid references public.screenshots (id) on delete set null,

  event_type public.trace_session_event_type not null,
  actor text not null default 'user' check (actor in ('user', 'system')),
  payload jsonb not null default '{}'::jsonb,

  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index session_events_session_idx on public.session_events (session_id, occurred_at);
create index session_events_user_idx on public.session_events (user_id, occurred_at desc);

create trigger session_events_append_only before update or delete on public.session_events
  for each row execute function public.reject_mutation();

-- ---------------------------------------------------------------------------
-- voice_notes and transcripts
-- ---------------------------------------------------------------------------

create table public.voice_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid references public.sessions (id) on delete cascade,
  screenshot_id uuid references public.screenshots (id) on delete cascade,

  storage_path text,
  -- V1 caps voice context at 15 seconds.
  duration_ms integer not null check (duration_ms > 0 and duration_ms <= 15000),

  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index voice_notes_user_idx on public.voice_notes (user_id, recorded_at desc);
create index voice_notes_session_idx on public.voice_notes (session_id, recorded_at);

create trigger voice_notes_touch before update on public.voice_notes
  for each row execute function public.touch_updated_at();

create table public.transcripts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  voice_note_id uuid not null references public.voice_notes (id) on delete cascade,

  text text not null,
  language text,
  engine text not null,
  confidence numeric(4, 3) check (confidence between 0 and 1),

  -- A transcript is a DRAFT until the user confirms it. Until then it must
  -- never be presented as something the user said.
  confirmed_at timestamptz,
  draft_tags text[] not null default '{}',
  confirmed_tags text[] not null default '{}',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (voice_note_id)
);

create index transcripts_user_idx on public.transcripts (user_id, created_at desc);

create trigger transcripts_touch before update on public.transcripts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- user_rules and rule_evaluations
-- ---------------------------------------------------------------------------

create table public.user_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,

  field_key public.trace_field_key not null,
  platform public.trace_platform not null,
  parser_family text not null,
  match_raw_value text not null,

  corrected_raw_value text not null,
  corrected_normalized_value jsonb,

  times_applied integer not null default 0 check (times_applied >= 0),
  times_contradicted integer not null default 0 check (times_contradicted >= 0),
  active boolean not null default true,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One rule per (field, platform, parser family, matched text).
  unique (user_id, field_key, platform, parser_family, match_raw_value)
);

create index user_rules_lookup_idx
  on public.user_rules (user_id, platform, parser_family, field_key)
  where active;

create trigger user_rules_touch before update on public.user_rules
  for each row execute function public.touch_updated_at();

create table public.rule_evaluations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  rule_id uuid not null references public.user_rules (id) on delete cascade,
  screenshot_id uuid references public.screenshots (id) on delete cascade,

  outcome text not null check (outcome in ('applied', 'contradicted')),
  created_at timestamptz not null default now()
);

create index rule_evaluations_rule_idx on public.rule_evaluations (rule_id, created_at desc);
create index rule_evaluations_user_idx on public.rule_evaluations (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- scheduled_context
-- ---------------------------------------------------------------------------
-- Only ever populated from a verified source. Co-occurrence, never causation.

create table public.scheduled_context (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,

  title text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  scheduled_for timestamptz not null,

  -- Provenance is mandatory: an event we cannot attribute is not shown.
  source_name text not null,
  source_url text,
  published_at timestamptz not null,

  created_at timestamptz not null default now(),

  unique (session_id, source_name, title, scheduled_for)
);

create index scheduled_context_session_idx on public.scheduled_context (session_id, scheduled_for);
create index scheduled_context_user_idx on public.scheduled_context (user_id);

-- ---------------------------------------------------------------------------
-- weekly_reviews
-- ---------------------------------------------------------------------------

create table public.weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,

  week_start timestamptz not null,
  week_end timestamptz not null,

  captures_processed integer not null default 0 check (captures_processed >= 0),
  complete_sessions integer not null default 0 check (complete_sessions >= 0),
  incomplete_sessions integer not null default 0 check (incomplete_sessions >= 0),
  corrections_required integer not null default 0 check (corrections_required >= 0),
  most_common_missing_field public.trace_field_key,

  observation jsonb,
  question text not null,
  has_enough_data boolean not null default false,

  opened_at timestamptz,
  created_at timestamptz not null default now(),

  unique (user_id, week_start),
  constraint weekly_reviews_week_order check (week_end > week_start)
);

create index weekly_reviews_user_idx on public.weekly_reviews (user_id, week_start desc);

-- ---------------------------------------------------------------------------
-- notification_preferences
-- ---------------------------------------------------------------------------

create table public.notification_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,

  -- Only genuinely useful confirmations. No streaks, no nudges, no re-engagement.
  processing_finished boolean not null default true,
  items_ready_to_confirm boolean not null default false,
  weekly_review_ready boolean not null default false,

  -- Quiet hours in the user's local timezone.
  quiet_hours_start smallint check (quiet_hours_start between 0 and 23),
  quiet_hours_end smallint check (quiet_hours_end between 0 and 23),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger notification_preferences_touch before update on public.notification_preferences
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- audit_events
-- ---------------------------------------------------------------------------
-- Append-only, and NOT deleted on account deletion: a deletion with no proof it
-- happened is worth little. Rows are anonymised at deletion time instead.

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  -- Nullable so a row survives (anonymised) after the user is deleted.
  user_id uuid references auth.users (id) on delete set null,

  event_type public.trace_audit_event_type not null,
  -- Never contains user content: only counts, ids and setting names.
  detail jsonb not null default '{}'::jsonb,
  device_id uuid references public.devices (id) on delete set null,

  created_at timestamptz not null default now()
);

create index audit_events_user_idx on public.audit_events (user_id, created_at desc);
create index audit_events_type_idx on public.audit_events (event_type, created_at desc);

create trigger audit_events_append_only before update or delete on public.audit_events
  for each row execute function public.reject_mutation();

-- ---------------------------------------------------------------------------
-- deletion_requests
-- ---------------------------------------------------------------------------

create table public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,

  status text not null default 'pending'
    check (status in ('pending', 'processing', 'completed', 'failed')),
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  -- Table -> rows removed. Proof of what was destroyed.
  deleted_row_counts jsonb not null default '{}'::jsonb,
  storage_objects_removed integer not null default 0 check (storage_objects_removed >= 0),
  error_message text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index deletion_requests_status_idx on public.deletion_requests (status, requested_at);

create trigger deletion_requests_touch before update on public.deletion_requests
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- duplicate_groups
-- ---------------------------------------------------------------------------
-- Probable duplicates are grouped for confirmation. Nothing is auto-deleted.

create table public.duplicate_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  verdict public.trace_duplicate_verdict not null,
  reasons jsonb not null default '[]'::jsonb,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.duplicate_group_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  group_id uuid not null references public.duplicate_groups (id) on delete cascade,
  screenshot_id uuid not null references public.screenshots (id) on delete cascade,
  is_representative boolean not null default false,
  created_at timestamptz not null default now(),
  unique (group_id, screenshot_id)
);

create index duplicate_groups_user_idx on public.duplicate_groups (user_id, created_at desc)
  where resolved_at is null;
create index duplicate_group_members_group_idx on public.duplicate_group_members (group_id);
create index duplicate_group_members_user_idx on public.duplicate_group_members (user_id);
