#!/usr/bin/env bash
# Applies the migrations to a throwaway Postgres database (with small stand-ins
# for Supabase's auth and storage schemas) and runs the schema rule checks.
# Then dumps that database, restores the dump into a second one and checks the
# totals match (the same check as a real restore test, see docs/LAUNCH.md).
# Needs a local Postgres you can reach with psql. Uses $PGHOST/$PGUSER etc.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="cohort_portal_test_$$"
RESTORED="${DB}_restored"
DUMP="$(mktemp -t cohort-portal-dump.XXXXXX)"
cleanup() {
  psql -q -d postgres -c "drop database if exists $RESTORED" >/dev/null
  psql -q -d postgres -c "drop database if exists $DB" >/dev/null
  rm -f "$DUMP"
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
set +e
psql -q -At -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/schema_rules.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /FAIL\|ERROR\|passed/p"
status=${PIPESTATUS[0]}
set -e
[ "$status" -eq 0 ] || exit "$status"

# Restore round trip, with the same commands as docs/LAUNCH.md: a dump like
# scripts/backup.sh makes, restored into a database that already has the auth
# and storage schemas (as a new Supabase project does).
pg_dump -d "$DB" --format=custom --no-owner --no-privileges \
  --schema=public --schema=auth --schema=storage --file="$DUMP"
psql -q -d postgres -c "create database $RESTORED" >/dev/null
psql -q -v ON_ERROR_STOP=1 -d "$RESTORED" -f supabase/tests/supabase_stubs.sql >/dev/null
pg_restore --exit-on-error --no-owner --no-privileges --data-only --schema=auth --table=users -d "$RESTORED" "$DUMP"
pg_restore --exit-on-error --no-owner --no-privileges --schema=public -d "$RESTORED" "$DUMP"
before=$(psql -q -At -v ON_ERROR_STOP=1 -d "$DB" -f scripts/verify-totals.sql)
after=$(psql -q -At -v ON_ERROR_STOP=1 -d "$RESTORED" -f scripts/verify-totals.sql)
if [ "$before" != "$after" ]; then
  echo "FAIL: totals differ after restore"
  diff <(echo "$before") <(echo "$after") || true
  exit 1
fi
echo "ok: a dump restores with matching totals ($(echo "$before" | grep '^payments received' | cut -d'|' -f2) paise received, $(echo "$before" | grep '^payments|' | cut -d'|' -f2) payments)"
