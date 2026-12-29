#!/usr/bin/env bash
set -euo pipefail

keep_running() {
  cd "$1"
  shift

  while true; do
    "$@" || true
    sleep 5
  done
}

keep_running packages/indexer bun src/run.ts &
keep_running contracts bun run keep --exclusive &
wait
