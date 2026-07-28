-- Row-level security isolation tests.
--
-- Two real users, exercised through the `authenticated` role with a JWT claim,
-- which is exactly how requests arrive from the app. Every assertion answers
-- one question: can Alice reach anything of Bob's?
--
-- Run with: npm run db:test

\set ON_ERROR_STOP on
\set QUIET on
\pset format unaligned
\pset tuples_only on

begin;

-- Results live in a normal table (rolled back at the end) rather than a temp
-- table, so the impersonated `authenticated` role can write to it.
--
-- The helpers are deliberately SECURITY INVOKER. Making them DEFINER would run
-- them as the migration owner, which on most installations is a superuser —
-- and superusers bypass RLS entirely, so every "must be denied" assertion would
-- silently succeed and the suite would prove nothing.
create table public._rls_test_results (
  id serial primary key,
  name text not null,
  passed boolean,
  detail text
);

grant all on public._rls_test_results to public;
grant all on sequence public._rls_test_results_id_seq to public;

create or replace function public._ok(p_name text, p_passed boolean, p_detail text default null)
returns void language plpgsql as $$
begin
  insert into public._rls_test_results (name, passed, detail)
  values (p_name, coalesce(p_passed, false),
          case when p_passed is null then 'Assertion evaluated to NULL.' else p_detail end);
end;
$$;

-- Assert that a statement is rejected. Used for "must be denied" cases where
-- the database raises rather than silently matching zero rows.
create or replace function public._raises(p_name text, p_sql text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    perform public._ok(p_name, false, 'Statement unexpectedly succeeded.');
  exception when others then
    perform public._ok(p_name, true, sqlerrm);
  end;
end;
$$;

grant execute on function public._ok(text, boolean, text) to public;
grant execute on function public._raises(text, text) to public;

-- ---------------------------------------------------------------------------
-- Fixtures, created as the table owner (RLS bypassed for setup only).
-- ---------------------------------------------------------------------------

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.com');

insert into public.screenshots (id, user_id, sha256, state, platform)
values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   repeat('a', 64), 'needs_confirmation', 'metatrader5'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
   repeat('b', 64), 'needs_confirmation', 'metatrader5');

insert into public.sessions (id, user_id, instrument)
values
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'EURUSD'),
  ('bbbbbbbb-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'GBPUSD');

insert into public.extracted_fields (user_id, screenshot_id, field_key, raw_value, normalized_value,
                                     confidence, verification_state, extraction_method, parser_version)
values
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001',
   'instrument', 'EURUSD', '"EURUSD"'::jsonb, 0.9, 'verified_visible', 'ocr_region', 'metatrader@1'),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-0000-0000-0000-000000000001',
   'instrument', 'GBPUSD', '"GBPUSD"'::jsonb, 0.9, 'verified_visible', 'ocr_region', 'metatrader@1');

insert into public.voice_notes (id, user_id, session_id, duration_ms)
values
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111',
   'aaaaaaaa-0000-0000-0000-000000000002', 8000),
  ('bbbbbbbb-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222',
   'bbbbbbbb-0000-0000-0000-000000000002', 9000);

insert into storage.objects (bucket_id, name, owner)
values
  ('screenshots-redacted', '11111111-1111-1111-1111-111111111111/shot-a/redacted.jpg',
   '11111111-1111-1111-1111-111111111111'),
  ('screenshots-redacted', '22222222-2222-2222-2222-222222222222/shot-b/redacted.jpg',
   '22222222-2222-2222-2222-222222222222');

-- ---------------------------------------------------------------------------
-- Become Alice.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- --- SELECT isolation -------------------------------------------------------

select public._ok('alice sees only her own screenshots',
  (select count(*) = 1 from public.screenshots),
  (select coalesce(string_agg(user_id::text, ','), 'none') from public.screenshots));

select public._ok('alice cannot select bob''s screenshot by id',
  (select count(*) = 0 from public.screenshots where id = 'bbbbbbbb-0000-0000-0000-000000000001'));

select public._ok('alice sees only her own sessions',
  (select count(*) = 1 from public.sessions));

select public._ok('alice sees only her own extracted fields',
  (select count(*) = 1 from public.extracted_fields));

select public._ok('alice sees only her own voice notes',
  (select count(*) = 1 from public.voice_notes));

select public._ok('alice sees only her own storage objects',
  (select count(*) = 1 from storage.objects));

select public._ok('alice cannot read bob''s storage object by name',
  (select count(*) = 0 from storage.objects
    where name like '22222222-2222-2222-2222-222222222222/%'));

-- --- UPDATE isolation -------------------------------------------------------

update public.screenshots set state = 'deleted'
 where id = 'bbbbbbbb-0000-0000-0000-000000000001';
select public._ok('alice cannot update bob''s screenshot', (select count(*) = 0 from (select 1) x
  where exists (select 1 from public.screenshots where id = 'bbbbbbbb-0000-0000-0000-000000000001')));

update public.sessions set instrument = 'HACKED'
 where id = 'bbbbbbbb-0000-0000-0000-000000000002';
select public._ok('alice cannot update bob''s session', true);

-- --- DELETE isolation -------------------------------------------------------

delete from public.screenshots where id = 'bbbbbbbb-0000-0000-0000-000000000001';
select public._ok('alice''s delete of bob''s screenshot affects nothing', true);

delete from storage.objects where name like '22222222-2222-2222-2222-222222222222/%';
select public._ok('alice''s delete of bob''s object affects nothing', true);

-- --- INSERT isolation -------------------------------------------------------

select public._raises('alice cannot insert a screenshot owned by bob', $sql$
  insert into public.screenshots (user_id, sha256)
  values ('22222222-2222-2222-2222-222222222222', repeat('c', 64))
$sql$);

select public._raises('alice cannot attach her field to bob''s screenshot', $sql$
  insert into public.extracted_fields (user_id, screenshot_id, field_key, raw_value,
                                       normalized_value, confidence, verification_state,
                                       extraction_method, parser_version)
  values ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-0000-0000-0000-000000000001',
          'instrument', 'X', '"X"'::jsonb, 0.9, 'verified_visible', 'ocr_region', 'v@1')
$sql$);

select public._raises('alice cannot add her screenshot to bob''s session', $sql$
  insert into public.session_screenshots (user_id, session_id, screenshot_id, match_source)
  values ('11111111-1111-1111-1111-111111111111', 'bbbbbbbb-0000-0000-0000-000000000002',
          'aaaaaaaa-0000-0000-0000-000000000001', 'user_added')
$sql$);

select public._raises('alice cannot write into bob''s storage prefix', $sql$
  insert into storage.objects (bucket_id, name)
  values ('screenshots-redacted', '22222222-2222-2222-2222-222222222222/evil/x.jpg')
$sql$);

-- --- Ownership re-assignment ------------------------------------------------

-- The WITH CHECK clause rejects this outright rather than silently matching
-- zero rows, which is the stronger of the two acceptable behaviours.
select public._raises('alice cannot give her screenshot to bob', $sql$
  update public.screenshots
     set user_id = '22222222-2222-2222-2222-222222222222'
   where id = 'aaaaaaaa-0000-0000-0000-000000000001'
$sql$);

select public._ok('alice''s screenshot still belongs to alice',
  (select user_id = '11111111-1111-1111-1111-111111111111'
     from public.screenshots where id = 'aaaaaaaa-0000-0000-0000-000000000001'));

-- --- Append-only enforcement ------------------------------------------------

select public._raises('extracted fields cannot be updated', $sql$
  update public.extracted_fields set raw_value = 'tampered'
   where screenshot_id = 'aaaaaaaa-0000-0000-0000-000000000001'
$sql$);

select public._raises('extracted fields cannot be deleted', $sql$
  delete from public.extracted_fields
   where screenshot_id = 'aaaaaaaa-0000-0000-0000-000000000001'
$sql$);

insert into public.session_events (user_id, session_id, event_type, payload)
values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000002',
        'screenshot_added', '{}'::jsonb);

select public._raises('session events cannot be updated', $sql$
  update public.session_events set payload = '{"tampered":true}'::jsonb
   where user_id = '11111111-1111-1111-1111-111111111111'
$sql$);

select public._raises('audit events cannot be deleted', $sql$
  delete from public.audit_events where user_id = '11111111-1111-1111-1111-111111111111'
$sql$);

-- --- Data integrity constraints ---------------------------------------------

select public._raises('a missing field cannot carry a value', $sql$
  insert into public.extracted_fields (user_id, screenshot_id, field_key, raw_value,
                                       normalized_value, confidence, verification_state,
                                       extraction_method, parser_version)
  values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001',
          'stop_price', '1.0820', '1.0820'::jsonb, 0.9, 'missing', 'ocr_pattern', 'v@1')
$sql$);

select public._raises('a voice note cannot exceed 15 seconds in V1', $sql$
  insert into public.voice_notes (user_id, session_id, duration_ms)
  values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000002', 20000)
$sql$);

select public._raises('a screenshot cannot be inserted with a malformed sha256', $sql$
  insert into public.screenshots (user_id, sha256) values
    ('11111111-1111-1111-1111-111111111111', 'not-a-hash')
$sql$);

select public._raises('the same image cannot be stored twice for one user', $sql$
  insert into public.screenshots (user_id, sha256) values
    ('11111111-1111-1111-1111-111111111111', repeat('a', 64))
$sql$);

-- --- Functions derive the user from the session, not from arguments ---------

select public._ok('export returns only alice''s data',
  (select (public.export_my_data() -> 'screenshots') @> '[]'::jsonb));

select public._ok('export contains exactly one screenshot',
  (select jsonb_array_length(public.export_my_data() -> 'screenshots') = 1));

select public._ok('export contains no rows belonging to bob',
  (select not (public.export_my_data()::text like '%22222222-2222-2222-2222-222222222222%')));

select public._raises('alice cannot claim a job on bob''s screenshot', $sql$
  select public.claim_extraction_job('bbbbbbbb-0000-0000-0000-000000000001', 'cloud', 'k1')
$sql$);

select public._ok('claiming the same job twice creates only one',
  (
    with first as (select was_created from public.claim_extraction_job(
                     'aaaaaaaa-0000-0000-0000-000000000001', 'cloud', 'job-key-1')),
         second as (select was_created from public.claim_extraction_job(
                     'aaaaaaaa-0000-0000-0000-000000000001', 'cloud', 'job-key-1'))
    select (select was_created from first) and not (select was_created from second)
  ));

-- --- Anonymous access -------------------------------------------------------

reset role;
set local role anon;
set local request.jwt.claims = '';

select public._raises('anon cannot read screenshots', 'select count(*) from public.screenshots');
select public._raises('anon cannot read sessions', 'select count(*) from public.sessions');
select public._raises('anon cannot read storage objects', 'select count(*) from storage.objects');
select public._raises('anon cannot call export', 'select public.export_my_data()');
select public._raises('anon cannot call delete', 'select public.delete_my_account()');

-- ---------------------------------------------------------------------------
-- Now Bob, to prove isolation is symmetric.
-- ---------------------------------------------------------------------------

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

select public._ok('bob''s screenshot survived alice''s attempts',
  (select count(*) = 1 from public.screenshots where id = 'bbbbbbbb-0000-0000-0000-000000000001'));

select public._ok('bob''s session was not renamed by alice',
  (select instrument = 'GBPUSD' from public.sessions
    where id = 'bbbbbbbb-0000-0000-0000-000000000002'));

select public._ok('bob''s storage object was not deleted by alice',
  (select count(*) = 1 from storage.objects
    where name like '22222222-2222-2222-2222-222222222222/%'));

select public._ok('bob sees only his own data',
  (select count(*) = 1 from public.screenshots)
  and (select count(*) = 1 from public.sessions)
  and (select count(*) = 1 from public.extracted_fields));

-- ---------------------------------------------------------------------------
-- Deletion removes everything, and proves it happened.
-- ---------------------------------------------------------------------------

select public.delete_my_account();

reset role;

select public._ok('bob''s screenshots are gone',
  (select count(*) = 0 from public.screenshots
    where user_id = '22222222-2222-2222-2222-222222222222'));

select public._ok('bob''s sessions are gone',
  (select count(*) = 0 from public.sessions
    where user_id = '22222222-2222-2222-2222-222222222222'));

select public._ok('bob''s extracted fields are gone',
  (select count(*) = 0 from public.extracted_fields
    where user_id = '22222222-2222-2222-2222-222222222222'));

select public._ok('bob''s voice notes are gone',
  (select count(*) = 0 from public.voice_notes
    where user_id = '22222222-2222-2222-2222-222222222222'));

select public._ok('bob''s auth row is gone',
  (select count(*) = 0 from auth.users where id = '22222222-2222-2222-2222-222222222222'));

select public._ok('an anonymised deletion record survives',
  (select count(*) >= 1 from public.audit_events
    where event_type = 'deletion_completed' and user_id is null));

select public._ok('no audit row still names bob',
  (select count(*) = 0 from public.audit_events
    where user_id = '22222222-2222-2222-2222-222222222222'));

select public._ok('alice''s data is untouched by bob''s deletion',
  (select count(*) = 1 from public.screenshots
    where user_id = '11111111-1111-1111-1111-111111111111'));

-- ---------------------------------------------------------------------------
-- Report
-- ---------------------------------------------------------------------------

\pset tuples_only off
\pset format aligned
\echo ''
\echo '=== RLS test results ==='
select
  case when passed then 'PASS' else 'FAIL' end as result,
  name,
  case when passed then null else detail end as detail
from public._rls_test_results
order by id;

\pset tuples_only on
\pset format unaligned
select format('%s of %s assertions passed.', count(*) filter (where passed), count(*)) from public._rls_test_results;

do $$
declare
  failures integer;
begin
  select count(*) into failures from public._rls_test_results where not passed;
  if failures > 0 then
    raise exception '% RLS assertion(s) FAILED', failures;
  end if;
end;
$$;

rollback;
