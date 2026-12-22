#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PG_IMAGE="${POSTGRES_IMAGE:-postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67}"
REST_IMAGE="postgrest/postgrest@sha256:1347d7552b88f17832912c06afbf7c43209af6eeeb60834b04aae12c9bd9d5cc"
ID="pgrst-smoke-$$"
cleanup() { docker rm -f "$ID-pg" "$ID-rest" >/dev/null 2>&1 || true; docker network rm "$ID" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker network create "$ID" >/dev/null
docker run -d --rm --name "$ID-pg" --network "$ID" -e POSTGRES_PASSWORD=pw -v "$PWD/../../migrations":/migrations:ro "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$ID-pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
docker exec "$ID-pg" psql -U postgres -v ON_ERROR_STOP=1 -q -1 -f /migrations/001_baseline.sql >/dev/null
docker exec -i "$ID-pg" psql -U postgres -v ON_ERROR_STOP=1 -q <<'SQL'
ALTER ROLE authenticator PASSWORD 'authpw';
INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-111111111111','a@example.com'),('22222222-2222-2222-2222-222222222222','b@example.com');
CREATE TABLE public.notes (id serial PRIMARY KEY, owner uuid NOT NULL REFERENCES auth.users(id), body text);
INSERT INTO public.notes (owner, body) VALUES ('11111111-1111-1111-1111-111111111111','mine'),('22222222-2222-2222-2222-222222222222','theirs');
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_read ON public.notes FOR SELECT TO authenticated USING (owner = auth.uid());
CREATE POLICY own_write ON public.notes FOR INSERT TO authenticated WITH CHECK (owner = auth.uid());
CREATE TABLE public.catalog (id serial PRIMARY KEY, name text, grade text);
INSERT INTO public.catalog (name, grade) VALUES ('Steel, Alloy', '4140'), ('Steel', '1018'), ('50% glass fibre', 'PA66'), ('500 bar line', '316L');
GRANT SELECT ON public.catalog TO authenticated;
CREATE FUNCTION public.my_email() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT email FROM auth.users WHERE id = auth.uid() $$;
SQL
JWT_SECRET="$(python3 -c 'import secrets;print(secrets.token_urlsafe(48))')"
docker run -d --rm --name "$ID-rest" --network "$ID" -p 127.0.0.1::3000 \
  -e PGRST_DB_URI="postgres://authenticator:authpw@$ID-pg:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_SECRET="$JWT_SECRET" -e PGRST_SERVER_HOST=0.0.0.0 "$REST_IMAGE" >/dev/null
PORT=""
for _ in $(seq 1 40); do
  PORT="$(docker port "$ID-rest" 3000/tcp 2>/dev/null | head -1 | sed 's/.*://')"
  [ -n "$PORT" ] && curl -fsS -m 2 "http://127.0.0.1:$PORT/" >/dev/null 2>&1 && break
  sleep 1
done
cd ../..
JWT_SECRET="$JWT_SECRET" PGRST_URL="http://127.0.0.1:$PORT" npx ts-node -r reflect-metadata -r tsconfig-paths/register test/postgrest/smoke.ts
