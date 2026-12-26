import { verifyCreation } from "@delfos/account/creation";
import { CreationClaim } from "@delfos/account/credential";
import { instanceKey } from "@delfos/account/ledger";
import { AccountRelease, codeKey } from "@delfos/account/release";
import testnetAccount from "@delfos/account/test/testnet-account" with { type: "json" };
import { Operation, rpc, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";

import { ask, compose, submitAs } from "./direct.ts";
import { leftOpen, passed, RehearsalFailed, xlm } from "./report.ts";
import type { Stage } from "./stage.ts";

export const rehearseRenewal = Effect.fn("rehearseRenewal")(function* ({
  release,
  treasury,
}: Stage) {
  const keys = [
    codeKey(release.accountWasmHash),
    instanceKey(release.verifier.address),
    codeKey(release.verifier.wasmHash),
  ];

  const longest = (yield* longestLifetime) - 1;
  const before = yield* ledgersLeft(keys);

  const { hash, charged } = yield* submitAs(
    treasury,
    Operation.extendFootprintTtl({ extendTo: longest }),
    new SorobanDataBuilder().setReadOnly(keys).build(),
  );

  const after = yield* ledgersLeft(keys);

  yield* passed("the shared account code and verifier are renewed", {
    ledgersLeftBefore: before,
    ledgersLeftAfter: after,
    hash,
    chargedXlm: xlm(charged),
  });
});

export const rehearseArchivedReturn = Effect.fn("rehearseArchivedReturn")(
  function* ({ release, treasury }: Stage) {
    const { account, sponsor } = testnetAccount;
    const check = "an account idle for over a week returns from the archive";

    if ((yield* archivedEntries(treasury.publicKey(), account)) === 0) {
      return yield* leftOpen(
        check,
        `the sample account ${account} is not archived now`,
      );
    }

    const issuedBy: AccountRelease = {
      ...release,
      sponsor: yield* Schema.decodeEffect(AccountRelease.fields.sponsor)(
        sponsor,
      ),
    };

    const claim = yield* Schema.decodeUnknownEffect(
      Schema.toEncoded(CreationClaim),
    )(testnetAccount);

    yield* verifyCreation(issuedBy, claim);

    const { hash, charged } = yield* submitAs(treasury, readOwnerRule(account));

    yield* passed(check, {
      account,
      archivedAfter: yield* archivedEntries(treasury.publicKey(), account),
      hash,
      chargedXlm: xlm(charged),
    });
  },
);

const readOwnerRule = (contract: string) =>
  Operation.invokeContractFunction({
    contract,
    function: "get_context_rule",
    args: [xdr.ScVal.scvU32(0)],
  });

const archivedEntries = Effect.fn("archivedEntries")(function* (
  payer: string,
  account: string,
) {
  const transaction = yield* compose(payer, readOwnerRule(account));

  const simulation = yield* ask("the archived account", (server) =>
    server.simulateTransaction(transaction),
  );

  if (!rpc.Api.isSimulationSuccess(simulation)) {
    return yield* new RehearsalFailed({ check: account, found: "no answer" });
  }

  const { ext } = simulation.transactionData.build();

  return ext.type === "resourceExt"
    ? ext.resourceExt.archivedSorobanEntries.length
    : 0;
});

const ledgersLeft = Effect.fn("ledgersLeft")(function* (
  keys: ReadonlyArray<xdr.LedgerKey>,
) {
  const { entries, latestLedger } = yield* ask(
    "the shared lifetimes",
    (server) => server.getLedgerEntries(...keys),
  );

  return entries.map(
    ({ liveUntilLedgerSeq = latestLedger }) =>
      liveUntilLedgerSeq - latestLedger,
  );
});

const longestLifetime = Effect.gen(function* () {
  const { entries } = yield* ask("the archival settings", (server) =>
    server.getLedgerEntries(
      xdr.LedgerKey.configSetting(
        new xdr.LedgerKeyConfigSetting({
          configSettingId: xdr.ConfigSettingId.configSettingStateArchival,
        }),
      ),
    ),
  );

  const setting = entries[0]?.val;

  if (
    setting?.type !== "configSetting" ||
    setting.configSetting.type !== "configSettingStateArchival"
  ) {
    return yield* new RehearsalFailed({
      check: "the archival settings",
      found: "none",
    });
  }

  return setting.configSetting.stateArchivalSettings.maxEntryTtl;
});
