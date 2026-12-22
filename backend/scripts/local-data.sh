#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
envfile="${LOCAL_ENV_FILE:-$root/.env}"
pg_port="${LOCAL_PG_PORT:-54322}"; api_port="${LOCAL_API_PORT:-3001}"; s3_port="${LOCAL_S3_PORT:-8333}"
[ -f "$envfile" ] || { echo "no $envfile: copy .env.example to .env and fill it in first"; exit 1; }
DB_JWT_SECRET="$(grep -E '^DB_JWT_SECRET=' "$envfile" | tail -1 | cut -d= -f2- | sed 's/[[:space:]]*#.*$//' || true)"; export DB_JWT_SECRET
[ "${#DB_JWT_SECRET}" -ge 32 ] || { echo "set DB_JWT_SECRET in $envfile (openssl rand -hex 32)"; exit 1; }
compose() { docker compose -f "$root/docker-compose.local-data.yml" "$@"; }
wait_for() {
  local what="$1"; shift
  for _ in $(seq 1 60); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done
  echo "timed out waiting for $what"; return 1
}
psql_local() { docker exec -i "$(compose ps -q postgres)" psql -U postgres -v ON_ERROR_STOP=1 -At -q "$@"; }

cmd_up() {
  compose up -d postgres storage
  wait_for "Postgres" docker exec "$(compose ps -q postgres)" pg_isready -h 127.0.0.1 -U postgres
  (cd "$here/.." && MIGRATE_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:$pg_port/postgres" npm run -s db:migrate -- --env local)
  psql_local -c "ALTER ROLE authenticator WITH LOGIN PASSWORD 'authpw'" >/dev/null
  (cd "$here/.." && S3_REGION=us-east-1 S3_ENDPOINT="http://127.0.0.1:$s3_port" S3_FORCE_PATH_STYLE=true S3_ACCESS_KEY_ID=test S3_SECRET_ACCESS_KEY=testtesttest S3_BUCKET=emithran npx ts-node scripts/local-bucket.ts)
  compose --profile api up -d postgrest
  wait_for "the data API" curl -fsS -m 2 "http://127.0.0.1:$api_port/"
  echo "Postgres 127.0.0.1:$pg_port, data API http://127.0.0.1:$api_port, files 127.0.0.1:$s3_port"
}

cmd_invite() {
  local email="${1:?usage: npm run local:invite -- person@company.com}"
  psql_local -v email="$email" >/dev/null <<'SQL'
INSERT INTO public.authorized_users (email, full_name, role, is_active) VALUES (lower(:'email'), lower(:'email'), 'admin', true) ON CONFLICT DO NOTHING;
SELECT public.provision_user(lower(:'email'), lower(:'email'));
SQL
  echo "$email can sign in"
}

case "${1:-}" in
  up) cmd_up ;;
  invite) shift; cmd_invite "$@" ;;
  status) compose ps ;;
  down) compose --profile api down ;;
  reset) [ "${2:-}" = "--yes" ] || { echo "this deletes the local database and files: add --yes"; exit 1; }; compose --profile api down -v ;;
  *) echo "usage: local-data.sh up | invite <email> | status | down | reset --yes"; exit 1 ;;
esac
