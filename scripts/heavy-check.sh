#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: scripts/heavy-check.sh <command> [args...]" >&2
  exit 2
fi

if [ "${HEAVY_CHECK_HELD:-}" = "1" ]; then
  exec "$@"
fi

lock="$(git rev-parse --git-common-dir)/heavy-check.lock"
case "$lock" in
  /*) ;;
  *) lock="$PWD/$lock" ;;
esac

announced=0
until mkdir "$lock" 2>/dev/null; do
  holder="$(cat "$lock/pid" 2>/dev/null || true)"
  if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then
    if [ "$(cat "$lock/pid" 2>/dev/null || true)" = "$holder" ]; then
      rm -rf "$lock"
    fi
    continue
  fi
  if [ "$announced" -eq 0 ]; then
    echo "heavy-check: waiting for \"$(cat "$lock/cmd" 2>/dev/null || echo 'another check')\" (pid ${holder:-?}) to finish" >&2
    announced=1
  fi
  sleep 5
done

trap 'rm -rf "$lock"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
echo "$$" > "$lock/pid"
printf '%s\n' "$*" > "$lock/cmd"

HEAVY_CHECK_HELD=1 "$@"
