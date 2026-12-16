#!/usr/bin/env bash
# Post-deploy smoke test: bash scripts/smoke.sh https://your-app.vercel.app
set -euo pipefail
URL="${1:?usage: smoke.sh <app-url>}"
URL="${URL%/}"
fail=0

health=$(curl -fsS "$URL/api/health?deep=1" || true)
echo "health: $health"
if echo "$health" | grep -q '"schema":"up to date"'; then echo "✓ database schema up to date"
elif echo "$health" | grep -q 'demo store'; then echo "✗ running in demo mode (Supabase variables missing, or DEMO_MODE=true)"; fail=1
else echo "✗ database schema is not up to date (see missingMigrations)"; fail=1; fi
echo "$health" | grep -q '"aiProvider":"anthropic"' || echo "! AI provider is not anthropic (demo storyteller in use)"
echo "$health" | grep -q '"auth":"supabase"' || echo "! auth is not supabase (demo mode)"

for path in / /login; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$URL$path")
  if [ "$code" = "200" ]; then echo "✓ $path"; else echo "✗ $path returned $code"; fail=1; fi
done
code=$(curl -s -o /dev/null -w '%{http_code}' "$URL/api/me")
[ "$code" = "401" ] && echo "✓ /api/me rejects anonymous requests" || { echo "✗ /api/me returned $code without a session"; fail=1; }

exit $fail
