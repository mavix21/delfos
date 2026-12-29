#!/usr/bin/env bash
set -euo pipefail

STELLAR_SECRET_KEY="$HOUSE_SECRET" stellar keys add delfos-testnet-house
STELLAR_SECRET_KEY="$PAYER_SECRET" stellar keys add delfos-testnet-deployer
unset HOUSE_SECRET PAYER_SECRET

(cd packages/indexer && exec bun src/run.ts) &
(cd contracts && exec bun run dev) &

wait -n
exit 1
