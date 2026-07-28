-- Row-level security.
--
-- Every table is deny-by-default: RLS is enabled and no policy grants access to
-- anything except rows the caller owns. There is no service-role policy here —
-- the service role bypasses RLS by design, and is used only by Edge Functions
-- that perform their own authorization check first.
--
-- Policy shape, applied uniformly:
--   select : user_id = auth.uid()
--   insert : with check (user_id = auth.uid())  — you cannot insert for others
--   update : using (...) with check (...)       — and you cannot re-assign owner
--   delete : user_id = auth.uid()
--
-- Append-only tables get select + insert only. The `reject_mutation` triggers
-- back this up, so even a mistaken future policy cannot rewrite history.

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------

alter table public.profiles                 enable row level security;
alter table public.consent_records          enable row level security;
alter table public.devices                  enable row level security;
alter table public.screenshots              enable row level security;
alter table public.screenshot_derivatives   enable row level security;
alter table public.extraction_jobs          enable row level security;
alter table public.extracted_fields         enable row level security;
alter table public.user_corrections         enable row level security;
alter table public.sessions                 enable row level security;
alter table public.session_screenshots      enable row level security;
alter table public.session_match_rejections enable row level security;
alter table public.session_events           enable row level security;
alter table public.voice_notes              enable row level security;
alter table public.transcripts              enable row level security;
alter table public.user_rules               enable row level security;
alter table public.rule_evaluations         enable row level security;
alter table public.scheduled_context        enable row level security;
alter table public.weekly_reviews           enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.audit_events             enable row level security;
alter table public.deletion_requests        enable row level security;
alter table public.duplicate_groups         enable row level security;
alter table public.duplicate_group_members  enable row level security;

-- Force RLS even for the table owner, so a mistake in a definer function
-- cannot quietly read across accounts.
alter table public.profiles                 force row level security;
alter table public.consent_records          force row level security;
alter table public.devices                  force row level security;
alter table public.screenshots              force row level security;
alter table public.screenshot_derivatives   force row level security;
alter table public.extraction_jobs          force row level security;
alter table public.extracted_fields         force row level security;
alter table public.user_corrections         force row level security;
alter table public.sessions                 force row level security;
alter table public.session_screenshots      force row level security;
alter table public.session_match_rejections force row level security;
alter table public.session_events           force row level security;
alter table public.voice_notes              force row level security;
alter table public.transcripts              force row level security;
alter table public.user_rules               force row level security;
alter table public.rule_evaluations         force row level security;
alter table public.scheduled_context        force row level security;
alter table public.weekly_reviews           force row level security;
alter table public.notification_preferences force row level security;
alter table public.audit_events             force row level security;
alter table public.deletion_requests        force row level security;
alter table public.duplicate_groups         force row level security;
alter table public.duplicate_group_members  force row level security;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy profiles_insert_own on public.profiles
  for insert to authenticated with check (id = (select auth.uid()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy profiles_delete_own on public.profiles
  for delete to authenticated using (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Append-only tables: select + insert only.
-- ---------------------------------------------------------------------------

create policy consent_records_select_own on public.consent_records
  for select to authenticated using (user_id = (select auth.uid()));
create policy consent_records_insert_own on public.consent_records
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy extracted_fields_select_own on public.extracted_fields
  for select to authenticated using (user_id = (select auth.uid()));
create policy extracted_fields_insert_own on public.extracted_fields
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy user_corrections_select_own on public.user_corrections
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_corrections_insert_own on public.user_corrections
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy session_events_select_own on public.session_events
  for select to authenticated using (user_id = (select auth.uid()));
create policy session_events_insert_own on public.session_events
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy audit_events_select_own on public.audit_events
  for select to authenticated using (user_id = (select auth.uid()));
create policy audit_events_insert_own on public.audit_events
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Read/write tables
-- ---------------------------------------------------------------------------

-- Generates the four standard policies for a table with a `user_id` column.
do $$
declare
  t text;
begin
  foreach t in array array[
    'devices',
    'screenshots',
    'screenshot_derivatives',
    'extraction_jobs',
    'sessions',
    'session_screenshots',
    'session_match_rejections',
    'voice_notes',
    'transcripts',
    'user_rules',
    'rule_evaluations',
    'scheduled_context',
    'weekly_reviews',
    'duplicate_groups',
    'duplicate_group_members'
  ]
  loop
    execute format(
      'create policy %1$s_select_own on public.%1$s
         for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format(
      'create policy %1$s_insert_own on public.%1$s
         for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format(
      -- The WITH CHECK clause is what stops a user re-assigning a row to
      -- someone else, which USING alone would permit.
      'create policy %1$s_update_own on public.%1$s
         for update to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
    execute format(
      'create policy %1$s_delete_own on public.%1$s
         for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end;
$$;

-- notification_preferences is keyed by user_id as its primary key.
create policy notification_preferences_select_own on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy notification_preferences_insert_own on public.notification_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy notification_preferences_update_own on public.notification_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy notification_preferences_delete_own on public.notification_preferences
  for delete to authenticated using (user_id = (select auth.uid()));

-- deletion_requests: a user may request and read their own deletion. Only the
-- service role (which bypasses RLS) may mark one processed.
create policy deletion_requests_select_own on public.deletion_requests
  for select to authenticated using (user_id = (select auth.uid()));
create policy deletion_requests_insert_own on public.deletion_requests
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Cross-table integrity
-- ---------------------------------------------------------------------------
-- RLS keyed on `user_id` prevents reading another account's rows, but it would
-- still allow a user to attach THEIR row to ANOTHER user's parent (e.g. insert
-- an extracted_field with their own user_id but someone else's screenshot_id).
-- These triggers close that gap.

create or replace function public.assert_parent_owned()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  parent_table text := tg_argv[0];
  parent_column text := tg_argv[1];
  parent_user uuid;
  child_parent_id uuid;
begin
  execute format('select ($1).%I', parent_column) into child_parent_id using new;
  if child_parent_id is null then
    return new;
  end if;

  execute format('select user_id from public.%I where id = $1', parent_table)
    into parent_user using child_parent_id;

  if parent_user is null then
    raise exception 'Referenced %.% does not exist.', parent_table, child_parent_id
      using errcode = 'foreign_key_violation';
  end if;

  if parent_user <> new.user_id then
    raise exception 'Cannot attach a row to a % owned by another user.', parent_table
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

revoke all on function public.assert_parent_owned() from public, anon, authenticated;

create trigger screenshot_derivatives_parent_owned
  before insert or update on public.screenshot_derivatives
  for each row execute function public.assert_parent_owned('screenshots', 'screenshot_id');

create trigger extraction_jobs_parent_owned
  before insert or update on public.extraction_jobs
  for each row execute function public.assert_parent_owned('screenshots', 'screenshot_id');

create trigger extracted_fields_parent_owned
  before insert on public.extracted_fields
  for each row execute function public.assert_parent_owned('screenshots', 'screenshot_id');

create trigger user_corrections_parent_owned
  before insert on public.user_corrections
  for each row execute function public.assert_parent_owned('screenshots', 'screenshot_id');

create trigger session_screenshots_session_owned
  before insert or update on public.session_screenshots
  for each row execute function public.assert_parent_owned('sessions', 'session_id');

create trigger session_screenshots_screenshot_owned
  before insert or update on public.session_screenshots
  for each row execute function public.assert_parent_owned('screenshots', 'screenshot_id');

create trigger session_match_rejections_session_owned
  before insert or update on public.session_match_rejections
  for each row execute function public.assert_parent_owned('sessions', 'session_id');

create trigger session_events_session_owned
  before insert on public.session_events
  for each row execute function public.assert_parent_owned('sessions', 'session_id');

create trigger voice_notes_session_owned
  before insert or update on public.voice_notes
  for each row execute function public.assert_parent_owned('sessions', 'session_id');

create trigger transcripts_voice_note_owned
  before insert or update on public.transcripts
  for each row execute function public.assert_parent_owned('voice_notes', 'voice_note_id');

create trigger rule_evaluations_rule_owned
  before insert or update on public.rule_evaluations
  for each row execute function public.assert_parent_owned('user_rules', 'rule_id');

create trigger scheduled_context_session_owned
  before insert or update on public.scheduled_context
  for each row execute function public.assert_parent_owned('sessions', 'session_id');

create trigger duplicate_group_members_group_owned
  before insert or update on public.duplicate_group_members
  for each row execute function public.assert_parent_owned('duplicate_groups', 'group_id');

create trigger duplicate_group_members_screenshot_owned
  before insert or update on public.duplicate_group_members
  for each row execute function public.assert_parent_owned('screenshots', 'screenshot_id');

-- ---------------------------------------------------------------------------
-- New-user bootstrap
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  insert into public.notification_preferences (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
-- `anon` gets nothing. An unauthenticated caller can reach no table at all.

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Append-only tables: withhold UPDATE/DELETE at the grant level too, so the
-- protection does not depend on the trigger alone.
revoke update, delete on public.consent_records  from authenticated;
revoke update, delete on public.extracted_fields from authenticated;
revoke update, delete on public.user_corrections from authenticated;
revoke update, delete on public.session_events   from authenticated;
revoke update, delete on public.audit_events     from authenticated;
revoke update, delete on public.deletion_requests from authenticated;
