#!/usr/bin/env bash
set -euo pipefail

STELLAR_SECRET_KEY="$HOUSE_SECRET" stellar keys add --overwrite delfos-testnet-house
STELLAR_SECRET_KEY="$PAYER_SECRET" stellar keys add --overwrite delfos-testnet-deployer
unset HOUSE_SECRET PAYER_SECRET

keep_running() {
  cd "$1"
  shift

  while true; do
    "$@" || true
    sleep 5
  done
}

keep_running packages/indexer bun src/run.ts &
keep_running contracts bun run dev &
wait
