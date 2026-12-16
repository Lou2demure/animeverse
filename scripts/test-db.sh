#!/usr/bin/env bash
# Applies the Supabase migrations to a throwaway local PostgreSQL (with a
# minimal Supabase shim) and runs the RLS isolation tests.
# Requires PostgreSQL 15+ binaries (initdb, pg_ctl, psql) on PATH or in
# /usr/lib/postgresql/<v>/bin.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
export PATH="$PGBIN:$PATH"
TMP="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then
  chown -R postgres "$TMP"
  RUN_AS=(sudo -u postgres)
  command -v sudo >/dev/null || RUN_AS=(runuser -u postgres --)
fi
cleanup() { "${RUN_AS[@]}" pg_ctl -D "$TMP/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

"${RUN_AS[@]}" initdb -D "$TMP/data" -U postgres -A trust >/dev/null
"${RUN_AS[@]}" pg_ctl -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/log" start -w >/dev/null
PSQL=(psql -h "$TMP" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
for t in "$ROOT"/supabase/tests/*_test.sql; do
  db="av_$(basename "$t" .sql)"
  echo "== $(basename "$t")"
  "${PSQL[@]}" -c "create database $db"
  "${PSQL[@]}" -d "$db" -f "$ROOT/supabase/tests/supabase_shim.sql"
  for f in "$ROOT"/supabase/migrations/*.sql; do
    "${PSQL[@]}" -d "$db" -f "$f"
  done
  "${PSQL[@]}" -d "$db" -f "$t"
done
