#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PG_IMAGE="${POSTGRES_IMAGE:-postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67}"
NAME="isolation-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=pw -v "$PWD/../../migrations":/migrations:ro "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
for file in $(ls ../../migrations | grep -E '^[0-9]{3,}[a-z]?_.*\.sql$' | sort -n); do
  docker exec "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q -1 -f "/migrations/$file" >/dev/null
done
docker exec -i "$NAME" psql -U postgres -At -v ON_ERROR_STOP=1 < isolation.sql | grep -E "FAIL|checks,"
