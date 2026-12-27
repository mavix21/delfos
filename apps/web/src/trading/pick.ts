import { ContractId } from "@delfos/account/release";
import { Option, Schema } from "effect";

const RETURNING = "return-pick";

const Pick = Schema.Struct({
  match: Schema.optional(ContractId),
  market: Schema.NullOr(Schema.String),
  action: Schema.Literals(["buy", "sell"]),
  outcome: Schema.Literals(["Yes", "No"]),
  input: Schema.NullOr(Schema.String),
});

export type Pick = typeof Pick.Type;

const Saved = Schema.fromJsonString(Pick);

export const keepPick = (pick: Pick) =>
  sessionStorage.setItem(RETURNING, Schema.encodeSync(Saved)(pick));

export function takePick() {
  const pick = Option.liftThrowable(() =>
    sessionStorage.getItem(RETURNING),
  )().pipe(Option.flatMap(Schema.decodeUnknownOption(Saved)));

  if (Option.isSome(pick)) sessionStorage.removeItem(RETURNING);

  return Option.getOrNull(pick);
}
