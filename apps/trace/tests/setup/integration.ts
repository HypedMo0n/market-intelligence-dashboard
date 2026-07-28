/**
 * Integration-test setup.
 *
 * Integration tests run against a local Supabase stack when one is reachable.
 * When it is not, the RLS and persistence suites are skipped with a clear
 * message rather than silently passing — a skipped security test must never
 * look like a passing one.
 */
jest.setTimeout(60_000);
