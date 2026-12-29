#!/usr/bin/env bash
set -euo pipefail

STELLAR_SECRET_KEY="$HOUSE_SECRET" stellar keys add --overwrite delfos-testnet-house
STELLAR_SECRET_KEY="$PAYER_SECRET" stellar keys add --overwrite delfos-testnet-deployer
unset HOUSE_SECRET PAYER_SECRET

stop_both() {
  trap - TERM INT
  kill $(jobs -p) 2>/dev/null || true
  wait || true
}

trap 'stop_both; exit 0' TERM INT

(cd packages/indexer && exec bun src/run.ts) &
(cd contracts && exec bun run dev) &

wait -n || true
stop_both
exit 1
