#!/usr/bin/env bash
# Off-site backup of the portal: the database and the private files.
#
# Supabase's daily backups (Pro plan) cover the database only. Uploaded files
# (PAN, signed agreements, screenshots, signed PDFs) are NOT in them, so this
# script copies both. Run it from a trusted computer and keep the output on
# encrypted storage: it contains client personal data.
#
# Needs: pg_dump (PostgreSQL 15+ client), node, and these in the environment
# (never commit them):
#   SUPABASE_DB_URL            direct connection string (Project settings -> Database)
#   NEXT_PUBLIC_SUPABASE_URL   project URL
#   SUPABASE_SERVICE_ROLE_KEY  service role key (to read private files)
set -euo pipefail

: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL}"
: "${NEXT_PUBLIC_SUPABASE_URL:?Set NEXT_PUBLIC_SUPABASE_URL}"
: "${SUPABASE_SERVICE_ROLE_KEY:?Set SUPABASE_SERVICE_ROLE_KEY}"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="${1:-backups}/$stamp"
mkdir -p "$out"
chmod 700 "$out"

echo "Dumping the database..."
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges \
  --schema=public --schema=auth --schema=storage \
  --file="$out/database.dump"

echo "Copying private files..."
node "$(dirname "$0")/backup-storage.mjs" "$out/files"

echo "Recording totals for the restore check..."
psql "$SUPABASE_DB_URL" --no-psqlrc --quiet --tuples-only --file="$(dirname "$0")/verify-totals.sql" > "$out/totals.txt"

( cd "$out" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS )
echo "Backup written to $out"
