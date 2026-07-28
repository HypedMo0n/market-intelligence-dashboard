#!/usr/bin/env bash
#
# Apply every migration to a throwaway database and run the RLS isolation suite.
#
# Works two ways:
#   1. Against `supabase start` (the normal local workflow).
#   2. Against any plain PostgreSQL 14+ via TRACE_TEST_DATABASE_URL, using the
#      shim in supabase/tests/00_supabase_shim.sql. This is what CI uses, since
#      it needs no Docker.
#
# Usage:
#   npm run db:test
#   TRACE_TEST_DATABASE_URL=postgres://user@host:5432/postgres npm run db:test
#
set -euo pipefail

cd "$(dirname "$0")/.."

DB_NAME="${TRACE_TEST_DB_NAME:-trace_rls_test}"

if [[ -n "${TRACE_TEST_DATABASE_URL:-}" ]]; then
  ADMIN_URL="$TRACE_TEST_DATABASE_URL"
elif command -v supabase >/dev/null 2>&1 && supabase status >/dev/null 2>&1; then
  ADMIN_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
else
  cat >&2 <<'EOF'
No database available.

Either start the local Supabase stack:

    supabase start

or point this script at any PostgreSQL 14+ instance:

    TRACE_TEST_DATABASE_URL=postgresql://user@127.0.0.1:5432/postgres npm run db:test
EOF
  exit 1
fi

# Strip any database name from the admin URL so we can create a fresh one.
BASE_URL="${ADMIN_URL%/*}"
TEST_URL="$BASE_URL/$DB_NAME"

echo "==> Recreating $DB_NAME"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q \
  -c "drop database if exists $DB_NAME;" \
  -c "create database $DB_NAME;"

# The shim only creates objects that a real Supabase project already has, so
# applying it is a no-op there and essential everywhere else.
echo "==> Applying Supabase compatibility shim"
psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/00_supabase_shim.sql

echo "==> Applying migrations"
for migration in supabase/migrations/*.sql; do
  echo "    $(basename "$migration")"
  psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f "$migration"
done

echo "==> Running RLS isolation suite"
psql "$TEST_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls.test.sql

echo "==> Dropping $DB_NAME"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "drop database if exists $DB_NAME;"

echo "==> Database tests passed"
