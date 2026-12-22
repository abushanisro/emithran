#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
IMAGE="chrislusf/seaweedfs@sha256:c2658820e763294a9e9de7b36c81e59b879e3459148351aee4e31a126ca64860"
ID="s3-smoke-$$"
trap 'docker rm -f "$ID" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$ID" -p 127.0.0.1::8333 -v "$PWD/s3.json":/s3.json:ro "$IMAGE" server -s3 -s3.config=/s3.json -dir=/data >/dev/null
PORT=""
for _ in $(seq 1 60); do
  PORT="$(docker port "$ID" 8333/tcp 2>/dev/null | head -1 | sed 's/.*://')"
  [ -n "$PORT" ] && curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
  sleep 1
done
[ -n "$PORT" ] || { echo "S3 server did not start"; docker logs "$ID" | tail -20; exit 1; }
cd ../..
export S3_TEST_ENDPOINT="http://127.0.0.1:$PORT"
npx ts-node -r tsconfig-paths/register test/storage/smoke.ts
