#!/usr/bin/env bash
# Applies the migrations to a throwaway Postgres database (with small stand-ins
# for Supabase's auth and storage schemas) and runs the schema rule checks.
# Needs a local Postgres you can reach with psql. Uses $PGHOST/$PGUSER etc.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="cohort_portal_test_$$"
cleanup() {
  psql -q -d postgres -c "drop database if exists $DB" >/dev/null
  # The stub roles are cluster-wide; drop them so the next run starts clean.
  psql -q -d postgres -c "drop role if exists anon; drop role if exists authenticated; drop role if exists service_role;" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
psql -q -d postgres -c "create database $DB" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"
done
psql -q -At -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/schema_rules.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /FAIL\|ERROR\|passed/p"
exit "${PIPESTATUS[0]}"
