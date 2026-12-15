import { Effect, Schema } from "effect";

import { TESTNET_FLAGS } from "../release-schema.ts";
import { LimitExceeded } from "./errors.ts";
import { RESOURCES, type Usage } from "./rehearsal-service.ts";
import { decodeOutput } from "./stellar.ts";

const Amount = Schema.Union([Schema.Int, Schema.FiniteFromString]);

const Compute = Schema.Struct({
  contract_compute_v0: Schema.Struct({
    tx_max_instructions: Amount,
    fee_rate_per_instructions_increment: Amount,
    tx_memory_limit: Amount,
  }),
});

const LedgerCost = Schema.Struct({
  contract_ledger_cost_v0: Schema.Struct({
    tx_max_disk_read_entries: Amount,
    tx_max_disk_read_bytes: Amount,
    tx_max_write_ledger_entries: Amount,
    tx_max_write_bytes: Amount,
    fee_disk_read_ledger_entry: Amount,
    fee_write_ledger_entry: Amount,
    fee_disk_read1_kb: Amount,
    soroban_state_target_size_bytes: Amount,
    rent_fee1_kb_soroban_state_size_low: Amount,
    rent_fee1_kb_soroban_state_size_high: Amount,
    soroban_state_rent_fee_growth_factor: Amount,
  }),
});

const LedgerCostExtension = Schema.Struct({
  contract_ledger_cost_ext_v0: Schema.Struct({
    tx_max_footprint_entries: Amount,
    fee_write1_kb: Amount,
  }),
});

const Historical = Schema.Struct({
  contract_historical_data_v0: Schema.Struct({ fee_historical1_kb: Amount }),
});

const Events = Schema.Struct({
  contract_events_v0: Schema.Struct({
    tx_max_contract_events_size_bytes: Amount,
    fee_contract_events1_kb: Amount,
  }),
});

const Bandwidth = Schema.Struct({
  contract_bandwidth_v0: Schema.Struct({ fee_tx_size1_kb: Amount }),
});

const Archival = Schema.Struct({
  state_archival: Schema.Struct({
    max_entry_ttl: Amount,
    min_temporary_ttl: Amount,
    min_persistent_ttl: Amount,
    persistent_rent_rate_denominator: Amount,
    temp_rent_rate_denominator: Amount,
  }),
});

const StateSize = Schema.Struct({
  live_soroban_state_size_window: Schema.NonEmptyArray(Amount),
});

const Settings = Schema.Struct({
  updated_entry: Schema.Tuple([
    Compute,
    LedgerCost,
    LedgerCostExtension,
    Historical,
    Events,
    Bandwidth,
    Archival,
    StateSize,
  ]),
});

const SettingsOutput = Schema.Struct({
  updated_entry: Schema.Array(
    Schema.Record(Schema.String, Schema.Json).check(Schema.isMaxProperties(1)),
  ),
});

const SECTIONS = [
  "contract_compute_v0",
  "contract_ledger_cost_v0",
  "contract_ledger_cost_ext_v0",
  "contract_historical_data_v0",
  "contract_events_v0",
  "contract_bandwidth_v0",
  "state_archival",
  "live_soroban_state_size_window",
];

export const networkSettings = Effect.gen(function* () {
  const output = yield* decodeOutput(SettingsOutput, [
    "network",
    "settings",
    "--internal",
    "--output",
    "json",
    ...TESTNET_FLAGS,
  ]);

  const { updated_entry } = yield* Schema.decodeUnknownEffect(Settings)({
    updated_entry: SECTIONS.map((section) =>
      output.updated_entry.find((entry) => section in entry),
    ),
  });

  const [
    { contract_compute_v0: compute },
    { contract_ledger_cost_v0: cost },
    { contract_ledger_cost_ext_v0: extension },
    { contract_historical_data_v0: historical },
    { contract_events_v0: events },
    { contract_bandwidth_v0: bandwidth },
    { state_archival: archival },
    { live_soroban_state_size_window: window },
  ] = updated_entry;

  const stateBytes = window.reduce((total, size) => total + size, 0);

  return {
    archival,
    limits: {
      instructions: compute.tx_max_instructions,
      memory_bytes: compute.tx_memory_limit,
      disk_read_entries: cost.tx_max_disk_read_entries,
      footprint_entries: extension.tx_max_footprint_entries,
      write_entries: cost.tx_max_write_ledger_entries,
      disk_read_bytes: cost.tx_max_disk_read_bytes,
      write_bytes: cost.tx_max_write_bytes,
      event_bytes: events.tx_max_contract_events_size_bytes,
    },
    rates: {
      per_instruction_increment: compute.fee_rate_per_instructions_increment,
      per_disk_read_entry: cost.fee_disk_read_ledger_entry,
      per_write_entry: cost.fee_write_ledger_entry,
      per_disk_read_1kb: cost.fee_disk_read1_kb,
      per_write_1kb: extension.fee_write1_kb,
      per_historical_1kb: historical.fee_historical1_kb,
      per_event_1kb: events.fee_contract_events1_kb,
      per_transaction_size_1kb: bandwidth.fee_tx_size1_kb,
      state_bytes: Math.ceil(stateBytes / window.length),
      state_target_bytes: cost.soroban_state_target_size_bytes,
      rent_1kb_at_empty: cost.rent_fee1_kb_soroban_state_size_low,
      rent_1kb_at_target: cost.rent_fee1_kb_soroban_state_size_high,
      rent_growth_factor: cost.soroban_state_rent_fee_growth_factor,
      persistent_rent_denominator: archival.persistent_rent_rate_denominator,
      temporary_rent_denominator: archival.temp_rent_rate_denominator,
    },
  };
});

export type NetworkSettings = Effect.Success<typeof networkSettings>;

export type Limits = NetworkSettings["limits"];

export const withinLimits = Effect.fn("withinLimits")(function* (
  path: string,
  usage: Partial<Pick<Usage, (typeof RESOURCES)[number]>>,
  limits: Limits,
) {
  for (const resource of RESOURCES) {
    const used = usage[resource];

    if (used !== undefined && used > limits[resource]) {
      return yield* new LimitExceeded({
        path,
        resource,
        used,
        limit: limits[resource],
      });
    }
  }
});
