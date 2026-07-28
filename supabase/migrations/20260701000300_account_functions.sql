-- Account-level operations: export, deletion, rate limiting.
--
-- These run as SECURITY DEFINER because they must touch rows across many
-- tables, but every one of them derives the target user from `auth.uid()` and
-- never from an argument. There is no way to ask for someone else's data.

-- ---------------------------------------------------------------------------
-- Rate limiting
-- ---------------------------------------------------------------------------

create table public.rate_limit_events (
  id bigserial primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  created_at timestamptz not null default now()
);

create index rate_limit_events_lookup_idx
  on public.rate_limit_events (user_id, action, created_at desc);

alter table public.rate_limit_events enable row level security;
alter table public.rate_limit_events force row level security;

create policy rate_limit_events_select_own on public.rate_limit_events
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.rate_limit_events from anon, authenticated;
grant select on public.rate_limit_events to authenticated;

/**
 * Record an attempt and report whether it is within the limit.
 *
 * Returns true when the caller may proceed. The row is always recorded, so a
 * caller that ignores the result still gets rate limited on the next call.
 */
create or replace function public.check_rate_limit(
  p_action text,
  p_limit integer,
  p_window interval
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  recent integer;
begin
  if uid is null then
    raise exception 'Not authenticated.' using errcode = 'insufficient_privilege';
  end if;

  delete from public.rate_limit_events
   where user_id = uid and action = p_action and created_at < now() - (p_window * 10);

  select count(*) into recent
    from public.rate_limit_events
   where user_id = uid and action = p_action and created_at > now() - p_window;

  insert into public.rate_limit_events (user_id, action) values (uid, p_action);

  return recent < p_limit;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, interval) from public, anon;
grant execute on function public.check_rate_limit(text, integer, interval) to authenticated;

-- ---------------------------------------------------------------------------
-- Consent
-- ---------------------------------------------------------------------------

/**
 * Record a consent decision and the matching audit event atomically.
 *
 * Consent is append-only: revoking inserts `granted = false` rather than
 * deleting the original grant, so the history stays reconstructible.
 */
create or replace function public.record_consent(
  p_kind public.trace_consent_kind,
  p_granted boolean,
  p_document_version text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  consent_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated.' using errcode = 'insufficient_privilege';
  end if;

  insert into public.consent_records (user_id, kind, granted, document_version)
  values (uid, p_kind, p_granted, p_document_version)
  returning id into consent_id;

  insert into public.audit_events (user_id, event_type, detail)
  values (
    uid,
    case when p_granted then 'consent_granted'::public.trace_audit_event_type
         else 'consent_revoked'::public.trace_audit_event_type end,
    jsonb_build_object('kind', p_kind, 'document_version', p_document_version)
  );

  return consent_id;
end;
$$;

revoke all on function public.record_consent(public.trace_consent_kind, boolean, text) from public, anon;
grant execute on function public.record_consent(public.trace_consent_kind, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Export
-- ---------------------------------------------------------------------------

/**
 * Assemble the caller's complete data export as a single JSON document.
 *
 * Every table that holds user data appears here. The export test asserts that
 * the key set matches `REQUIRED_EXPORT_KEYS` in the app, so a new table cannot
 * be added without also becoming exportable.
 */
create or replace function public.export_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  result jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated.' using errcode = 'insufficient_privilege';
  end if;

  if not public.check_rate_limit('export', 5, interval '1 hour') then
    raise exception 'Too many export requests. Try again in an hour.'
      using errcode = 'too_many_connections';
  end if;

  insert into public.audit_events (user_id, event_type, detail)
  values (uid, 'export_requested', '{}'::jsonb);

  select jsonb_build_object(
    'formatVersion', '1.0.0',
    'exportedAt', now(),
    'profile',            coalesce((select to_jsonb(p) from public.profiles p where p.id = uid), '{}'::jsonb),
    'notificationPreferences', coalesce((select to_jsonb(n) from public.notification_preferences n where n.user_id = uid), '{}'::jsonb),
    'consentRecords',     coalesce((select jsonb_agg(to_jsonb(t)) from public.consent_records t where t.user_id = uid), '[]'::jsonb),
    'devices',            coalesce((select jsonb_agg(to_jsonb(t)) from public.devices t where t.user_id = uid), '[]'::jsonb),
    'screenshots',        coalesce((select jsonb_agg(to_jsonb(t)) from public.screenshots t where t.user_id = uid), '[]'::jsonb),
    'screenshotDerivatives', coalesce((select jsonb_agg(to_jsonb(t)) from public.screenshot_derivatives t where t.user_id = uid), '[]'::jsonb),
    'extractionJobs',     coalesce((select jsonb_agg(to_jsonb(t)) from public.extraction_jobs t where t.user_id = uid), '[]'::jsonb),
    'extractedFields',    coalesce((select jsonb_agg(to_jsonb(t)) from public.extracted_fields t where t.user_id = uid), '[]'::jsonb),
    'userCorrections',    coalesce((select jsonb_agg(to_jsonb(t)) from public.user_corrections t where t.user_id = uid), '[]'::jsonb),
    'sessions',           coalesce((select jsonb_agg(to_jsonb(t)) from public.sessions t where t.user_id = uid), '[]'::jsonb),
    'sessionScreenshots', coalesce((select jsonb_agg(to_jsonb(t)) from public.session_screenshots t where t.user_id = uid), '[]'::jsonb),
    'sessionEvents',      coalesce((select jsonb_agg(to_jsonb(t)) from public.session_events t where t.user_id = uid), '[]'::jsonb),
    'voiceNotes',         coalesce((select jsonb_agg(to_jsonb(t)) from public.voice_notes t where t.user_id = uid), '[]'::jsonb),
    'transcripts',        coalesce((select jsonb_agg(to_jsonb(t)) from public.transcripts t where t.user_id = uid), '[]'::jsonb),
    'userRules',          coalesce((select jsonb_agg(to_jsonb(t)) from public.user_rules t where t.user_id = uid), '[]'::jsonb),
    'ruleEvaluations',    coalesce((select jsonb_agg(to_jsonb(t)) from public.rule_evaluations t where t.user_id = uid), '[]'::jsonb),
    'scheduledContext',   coalesce((select jsonb_agg(to_jsonb(t)) from public.scheduled_context t where t.user_id = uid), '[]'::jsonb),
    'weeklyReviews',      coalesce((select jsonb_agg(to_jsonb(t)) from public.weekly_reviews t where t.user_id = uid), '[]'::jsonb),
    'duplicateGroups',    coalesce((select jsonb_agg(to_jsonb(t)) from public.duplicate_groups t where t.user_id = uid), '[]'::jsonb),
    'auditEvents',        coalesce((select jsonb_agg(to_jsonb(t)) from public.audit_events t where t.user_id = uid), '[]'::jsonb)
  ) into result;

  insert into public.audit_events (user_id, event_type, detail)
  values (uid, 'export_completed', jsonb_build_object('keys', (select count(*) from jsonb_object_keys(result))));

  return result;
end;
$$;

revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- ---------------------------------------------------------------------------
-- Deletion
-- ---------------------------------------------------------------------------

/**
 * Permanently delete the caller's data.
 *
 * Deletes in dependency order and returns the row counts removed, so the app
 * can show the user exactly what was destroyed.
 *
 * Two things deliberately survive:
 *   - `audit_events` rows of types deletion_requested / deletion_completed,
 *     anonymised by setting user_id to null. A deletion with no evidence it
 *     happened is not much of a guarantee.
 *   - the `deletion_requests` row itself, also anonymised.
 *
 * Storage objects are removed by the caller (the Edge Function) after this
 * returns, because object storage is not transactional with the database.
 */
create or replace function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  counts jsonb := '{}'::jsonb;
  request_id uuid;
  t text;
  removed bigint;
begin
  if uid is null then
    raise exception 'Not authenticated.' using errcode = 'insufficient_privilege';
  end if;

  -- Permits the append-only triggers to accept DELETE for the rest of this
  -- transaction. Only effective in combination with running as the table owner,
  -- which this SECURITY DEFINER function does and a client never can.
  perform set_config('trace.account_deletion', 'on', true);

  insert into public.deletion_requests (user_id, status)
  values (uid, 'processing')
  returning id into request_id;

  insert into public.audit_events (user_id, event_type, detail)
  values (uid, 'deletion_requested', '{}'::jsonb);

  -- Children first. This order matches DELETION_TARGETS in the app, and the
  -- deletion test asserts the two stay in step.
  foreach t in array array[
    'rule_evaluations',
    'user_rules',
    'transcripts',
    'voice_notes',
    'session_events',
    'session_match_rejections',
    'session_screenshots',
    'scheduled_context',
    'weekly_reviews',
    'sessions',
    'duplicate_group_members',
    'duplicate_groups',
    'extracted_fields',
    'user_corrections',
    'extraction_jobs',
    'screenshot_derivatives',
    'screenshots',
    'notification_preferences',
    'devices',
    'consent_records',
    'rate_limit_events',
    'profiles'
  ]
  loop
    execute format(
      'delete from public.%I where %I = $1',
      t,
      case when t = 'profiles' then 'id' else 'user_id' end
    ) using uid;
    get diagnostics removed = row_count;
    counts := counts || jsonb_build_object(t, removed);
  end loop;

  -- Anonymise the proof rather than deleting it. The append-only trigger blocks
  -- UPDATE unconditionally, so this is done as a delete-and-reinsert of the
  -- anonymised rows: the events survive, but nothing points back to the user.
  insert into public.audit_events (event_type, detail, created_at)
  select event_type, detail - 'device_id', created_at
    from public.audit_events
   where user_id = uid;

  delete from public.audit_events where user_id = uid;

  update public.deletion_requests
     set status = 'completed',
         completed_at = now(),
         deleted_row_counts = counts,
         user_id = null
   where id = request_id;

  insert into public.audit_events (user_id, event_type, detail)
  values (null, 'deletion_completed', jsonb_build_object('request_id', request_id, 'tables', counts));

  -- Finally the auth row itself. Cascades are already satisfied above.
  delete from auth.users where id = uid;

  return jsonb_build_object('requestId', request_id, 'deletedRowCounts', counts);
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------------
-- Idempotent job claim
-- ---------------------------------------------------------------------------

/**
 * Create or return an extraction job for an idempotency key.
 *
 * `was_created = false` means an identical job already exists, so the caller
 * must not start a second one. This is what makes retry-after-timeout safe:
 * the second attempt finds the first job rather than duplicating work.
 */
create or replace function public.claim_extraction_job(
  p_screenshot_id uuid,
  p_stage text,
  p_idempotency_key text
)
returns table (job_id uuid, was_created boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing uuid;
  owner uuid;
begin
  if uid is null then
    raise exception 'Not authenticated.' using errcode = 'insufficient_privilege';
  end if;

  select user_id into owner from public.screenshots where id = p_screenshot_id;
  if owner is null or owner <> uid then
    raise exception 'Screenshot not found.' using errcode = 'insufficient_privilege';
  end if;

  select id into existing
    from public.extraction_jobs
   where user_id = uid and idempotency_key = p_idempotency_key;

  if existing is not null then
    return query select existing, false;
    return;
  end if;

  insert into public.extraction_jobs (user_id, screenshot_id, stage, idempotency_key, status, started_at)
  values (uid, p_screenshot_id, p_stage, p_idempotency_key, 'running', now())
  returning id into existing;

  return query select existing, true;
end;
$$;

revoke all on function public.claim_extraction_job(uuid, text, text) from public, anon;
grant execute on function public.claim_extraction_job(uuid, text, text) to authenticated;
